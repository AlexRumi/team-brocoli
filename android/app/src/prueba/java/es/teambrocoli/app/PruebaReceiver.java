package es.teambrocoli.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import java.util.HashMap;
import java.util.Map;

public class PruebaReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent i) {
    Map<String, String> d = new HashMap<>();
    for (String k : new String[] {"kind", "title", "body", "url"}) d.put(k, i.getStringExtra(k));
    PushService.show(c, d);
  }
}
