package es.teambrocoli.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

/** Recibe los avisos y los pinta la propia app: sin navegador ni dirección web. */
public class PushService extends FirebaseMessagingService {
  // Los mismos tipos que en Configuración → Notificaciones
  static final String[][] KINDS = {
      {"plan", "Alguien va hoy"}, {"juicio", "Juicios"}, {"reminder", "Recordatorio 21:00"},
      {"nudge", "Toques y reacciones"}, {"chat", "Chat"}, {"bug", "Fallos reportados"}};

  static void createChannels(Context c) {
    if (Build.VERSION.SDK_INT < 26) return;
    NotificationManager nm = c.getSystemService(NotificationManager.class);
    for (String[] k : KINDS)
      nm.createNotificationChannel(new NotificationChannel(k[0], k[1], NotificationManager.IMPORTANCE_HIGH));
  }

  @Override public void onMessageReceived(RemoteMessage msg) { show(this, msg.getData()); }

  static void show(Context c, Map<String, String> d) {
    String title = d.get("title"), body = d.get("body");
    if (title == null || title.isEmpty()) return;
    if (Build.VERSION.SDK_INT >= 33
        && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return;
    String kind = "chat";
    int n = 0;
    for (int i = 0; i < KINDS.length; i++) if (KINDS[i][0].equals(d.get("kind"))) { kind = KINDS[i][0]; n = i; }
    createChannels(c);
    Intent open = new Intent(c, MainActivity.class)
        .putExtra(MainActivity.EXTRA_URL, d.get("url"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
    PendingIntent tap = PendingIntent.getActivity(c, n, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    // Un aviso del mismo tipo sustituye al anterior: no se acumulan
    c.getSystemService(NotificationManager.class).notify(kind, 1, new NotificationCompat.Builder(c, kind)
        .setSmallIcon(R.drawable.ic_stat)
        .setColor(c.getColor(R.color.green))
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
        .setShowWhen(true)
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setDefaults(NotificationCompat.DEFAULT_ALL)
        .setAutoCancel(true)
        .setContentIntent(tap)
        .build());
  }

  // Si Google cambia el identificador del móvil, la web lo vuelve a guardar al abrir la app
  @Override public void onNewToken(String token) { }
}
