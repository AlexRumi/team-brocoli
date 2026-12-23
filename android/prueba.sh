#!/bin/bash
# Lo ejecuta GitHub dentro del emulador: abre la app, lanza avisos y hace capturas
S=salida; P=es.teambrocoli.app
adb install -r app/build/outputs/apk/prueba/app-prueba.apk
adb logcat -c
foto() { adb exec-out screencap -p > $S/$1.png; }
aviso() { adb shell "am broadcast -n $P/.PruebaReceiver --es kind $1 --es title '$2' --es body '$3' --es url './?go=chat'"; }
adb shell am start -W -n $P/.MainActivity; sleep 25; foto 1-abrir
adb shell pm grant $P android.permission.POST_NOTIFICATIONS
adb shell input keyevent HOME; sleep 2
aviso plan "🥦 Fran va hoy al gym" "A las 19:00. ¿Te apuntas?"
aviso chat "💬 John" "Primer mensaje"; sleep 3
aviso chat "💬 Greg" "Hoy toca pierna y no hay excusa que valga, que ya os conozco a todos y luego pasa lo que pasa"
sleep 2; foto 2-flotante; sleep 6
adb shell cmd statusbar expand-notifications; sleep 3; foto 3-avisos
adb shell cmd statusbar collapse; sleep 1
adb shell dumpsys notification --noredact | grep -A25 "pkg=$P" > $S/avisos.txt
adb shell am start -W -n $P/.MainActivity --es url './?go=chat'; sleep 6; foto 4-pulsar
adb shell input keyevent BACK; sleep 2; adb shell dumpsys activity activities | grep -m3 -i "resumed" > $S/atras.txt
adb logcat -d | grep -i -E "AndroidRuntime|chromium|FATAL|Firebase|$P" | tail -150 > $S/logcat.txt
exit 0
