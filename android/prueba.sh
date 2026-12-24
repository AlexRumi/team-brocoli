#!/bin/bash
# Lo ejecuta GitHub dentro del emulador: abre la app, lanza avisos y hace capturas
S=salida; P=es.teambrocoli.app

# Copia de la app en modo demo, servida aquí como si fuera teambrocoli.es
W=/tmp/web; rm -rf $W; mkdir $W; (cd .. && cp -r *.html *.js *.css *.json *.png *.webp js fonts demo $W/)
sed -i -E 's|SUPABASE_URL: "[^"]*"|SUPABASE_URL: ""|; s|SUPABASE_KEY: "[^"]*"|SUPABASE_KEY: ""|; s|DEMO_SAMPLE_DATA: false|DEMO_SAMPLE_DATA: true|; s|"2027-01-04"|"2026-09-07"|' $W/config.js
cp prueba.html $W/
openssl req -x509 -newkey rsa:2048 -nodes -keyout /tmp/k.pem -out /tmp/c.pem -days 2 -subj /CN=teambrocoli.es -addext subjectAltName=DNS:teambrocoli.es 2>/dev/null
python3 - <<'PY' &
import http.server, ssl, functools
h=functools.partial(http.server.SimpleHTTPRequestHandler, directory='/tmp/web')
s=http.server.ThreadingHTTPServer(('0.0.0.0',8443),h)
c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain('/tmp/c.pem','/tmp/k.pem')
s.socket=c.wrap_socket(s.socket,server_side=True); s.serve_forever()
PY
adb root; sleep 3; adb wait-for-device
echo '_ --host-resolver-rules="MAP teambrocoli.es:443 10.0.2.2:8443" --ignore-certificate-errors' > /tmp/wv; adb push /tmp/wv /data/local/tmp/webview-command-line; adb shell chmod 644 /data/local/tmp/webview-command-line
adb install -r app/build/outputs/apk/prueba/app-prueba.apk
adb logcat -c
foto() { adb exec-out screencap -p > $S/$1.png; }
aviso() { adb shell "am broadcast -n $P/.PruebaReceiver --es kind $1 --es title '$2' --es body '$3' --es url './?go=chat'"; }
adb shell am start -W -n $P/.MainActivity; sleep 25; foto 1-abrir
adb shell pm grant $P android.permission.POST_NOTIFICATIONS
adb shell am start -W -n $P/.MainActivity --es url https://teambrocoli.es/prueba.html; sleep 15; foto 5-puente
adb shell input tap 540 1700; sleep 5; foto 6-elegir-foto; adb shell input keyevent BACK; sleep 2; foto 7-tras-cancelar
adb shell input tap 540 1450; sleep 6; foto 11-hacer-foto; adb shell input keyevent BACK; sleep 2; foto 12-tras-camara
adb shell input tap 540 2000; sleep 12; foto 8-dentro
adb shell am force-stop $P; adb shell am start -W -n $P/.MainActivity --es url 'https://teambrocoli.es/prueba.html#entrar'; sleep 30; foto 8b-dentro
# Arranque de cero con la sesión iniciada, grabado para ver que no hay cortes
adb shell settings put global animator_duration_scale 1
for n in 1 2; do
  adb shell am force-stop $P; adb shell input keyevent HOME; sleep 3
  adb shell screenrecord --time-limit 12 /sdcard/arranque$n.mp4 & sleep 2
  adb shell am start -W -n $P/.MainActivity > $S/arranque$n.txt; wait $!; sleep 1; adb pull /sdcard/arranque$n.mp4 $S/ >/dev/null
done
adb shell ls -l /sdcard/Download > $S/descargas.txt; adb shell "cat /sdcard/Download/prueba*.json" >> $S/descargas.txt
adb shell input keyevent HOME; sleep 2
aviso plan "🥦 Fran va hoy al gym" "A las 19:00. ¿Te apuntas?"
aviso chat "💬 John" "Primer mensaje"; sleep 3
aviso chat "💬 Greg" "Hoy toca pierna y no hay excusa que valga, que ya os conozco a todos y luego pasa lo que pasa"
sleep 2; foto 2-flotante; sleep 6
adb shell cmd statusbar expand-notifications; sleep 3; foto 3-avisos
adb shell cmd statusbar collapse; sleep 1
adb shell dumpsys notification --noredact | grep -A25 "pkg=$P" > $S/avisos.txt
adb shell am start -W -n $P/.MainActivity --es url './?go=chat'; sleep 8; foto 4-pulsar
adb shell input keyevent BACK; sleep 3; foto 9-atras; adb shell input keyevent BACK; sleep 3; foto 10-atras2; adb shell dumpsys activity activities | grep -m3 -i "resumed" > $S/atras.txt
adb logcat -d | grep -i -E "AndroidRuntime|chromium|FATAL|Firebase|$P" | tail -150 > $S/logcat.txt
exit 0
