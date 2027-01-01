package io.github.ksan260307.ada;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.os.BatteryManager;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/** スマホの様子。A.D.A が「電力」や「通信」を知るのに使う */
final class Status {
  int battery = -1;
  boolean charging;
  String net = "";

  static Status of(Context c) {
    Status s = new Status();
    Intent i = c.getApplicationContext().registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
    if (i != null) {
      int level = i.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), scale = i.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
      s.battery = level < 0 || scale <= 0 ? -1 : level * 100 / scale;
      s.charging = i.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
    }
    ConnectivityManager m = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
    NetworkCapabilities n = m.getNetworkCapabilities(m.getActiveNetwork());
    s.net = n == null ? "圏外" : n.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "Wi-Fi" : n.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ? "モバイル回線" : "接続";
    return s;
  }
  String text() { return "スマートフォン" + (battery >= 0 ? "、電力" + battery + "%" + (charging ? "（充電中）" : "") : "") + "、通信" + net; }
  static String now() { return new SimpleDateFormat("yyyy-MM-dd HH:mm（E）", Locale.JAPAN).format(new Date()); }
}
