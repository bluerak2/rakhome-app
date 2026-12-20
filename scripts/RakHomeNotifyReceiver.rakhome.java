package __PACKAGE__;

import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 락홈 v1.2.1 — 예약 알림 수신기.
 * AlarmManager.setAndAllowWhileIdle(...)로 잡아 둔 알림을 받아 실제 Android 알림을 띄운다.
 * 예약 목록은 SharedPreferences(rakhome_notify_plan)에 보관해 재부팅(RakHomeNotifyBoot) 때 다시 잡는다.
 */
public class RakHomeNotifyReceiver extends BroadcastReceiver {

  public static final String CHANNEL_ID = "rakhome_reminders";
  public static final String CHANNEL_NAME = "락홈 알림";
  public static final String PREFS = "rakhome_notify_plan";
  public static final String ACTION_FIRE = "__PACKAGE__.RAKHOME_NOTIFY_FIRE";

  public static void ensureChannel(Context ctx) {
    if (Build.VERSION.SDK_INT >= 26) {
      try {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("분리수거·정기 케어, 결제·만기, 냉장고 소비기한, 오늘 일정 알림");
        ch.enableVibration(true);
        nm.createNotificationChannel(ch);
      } catch (Exception e) {}
    }
  }

  public static int reqCode(String id) {
    int h = 17;
    String s = (id == null || id.isEmpty()) ? "rakhome" : id;
    for (int i = 0; i < s.length(); i++) h = h * 31 + s.charAt(i);
    return h & 0x7fffffff;
  }

  private static int smallIconRes(Context ctx) {
    try {
      int res = ctx.getResources().getIdentifier("ic_stat_rakhome", "drawable", ctx.getPackageName());
      if (res != 0) return res;
    } catch (Exception e) {}
    return android.R.drawable.ic_dialog_info;
  }

  public static void postNotification(Context ctx, int notifId, String title, String body) {
    try {
      ensureChannel(ctx);
      Intent open = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
      PendingIntent pi = null;
      if (open != null) {
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        pi = PendingIntent.getActivity(ctx, notifId, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
      }
      String t = (title == null || title.isEmpty()) ? "락홈" : title;
      String b = (body == null) ? "" : body;
      NotificationCompat.Builder nb = new NotificationCompat.Builder(ctx, CHANNEL_ID)
        .setSmallIcon(smallIconRes(ctx))
        .setContentTitle(t)
        .setContentText(b)
        .setStyle(new NotificationCompat.BigTextStyle().bigText(b))
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setAutoCancel(true)
        .setColor(0xFFC94A53);
      if (pi != null) nb.setContentIntent(pi);
      NotificationManagerCompat.from(ctx).notify(notifId, nb.build());
    } catch (Exception e) {
      android.util.Log.w("RakHome", "notify failed: " + e.getMessage());
    }
  }

  public static void scheduleAlarm(Context ctx, String id, long atMs, String title, String body) {
    try {
      if (ctx == null || id == null || id.isEmpty() || atMs <= 0) return;
      ensureChannel(ctx);
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      if (am == null) return;
      int req = reqCode(id);
      Intent i = new Intent(ctx, RakHomeNotifyReceiver.class);
      i.setAction(ACTION_FIRE);
      i.setData(Uri.parse("rakhome://reminder/" + id));
      i.putExtra("id", id);
      i.putExtra("title", title == null ? "" : title);
      i.putExtra("body", body == null ? "" : body);
      PendingIntent pi = PendingIntent.getBroadcast(ctx, req, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
      if (Build.VERSION.SDK_INT >= 23) am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi);
      else am.set(AlarmManager.RTC_WAKEUP, atMs, pi);
      rememberPlan(ctx, id, atMs, title, body);
    } catch (Exception e) {
      android.util.Log.w("RakHome", "schedule failed: " + e.getMessage());
    }
  }

  public static void cancelAlarm(Context ctx, String id) {
    try {
      if (ctx == null || id == null || id.isEmpty()) return;
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      Intent i = new Intent(ctx, RakHomeNotifyReceiver.class);
      i.setAction(ACTION_FIRE);
      i.setData(Uri.parse("rakhome://reminder/" + id));
      PendingIntent pi = PendingIntent.getBroadcast(ctx, reqCode(id), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
      if (am != null) am.cancel(pi);
      pi.cancel();
      removePlan(ctx, id);
    } catch (Exception e) {}
  }

  public static void cancelAll(Context ctx) {
    try {
      if (ctx == null) return;
      SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      JSONArray arr = new JSONArray(sp.getString("plan", "[]"));
      AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
      for (int k = 0; k < arr.length(); k++) {
        JSONObject o = arr.optJSONObject(k);
        if (o == null) continue;
        String id = o.optString("id", "");
        if (id.isEmpty()) continue;
        Intent i = new Intent(ctx, RakHomeNotifyReceiver.class);
        i.setAction(ACTION_FIRE);
        i.setData(Uri.parse("rakhome://reminder/" + id));
        PendingIntent pi = PendingIntent.getBroadcast(ctx, reqCode(id), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        if (am != null) am.cancel(pi);
        pi.cancel();
      }
      sp.edit().putString("plan", "[]").apply();
    } catch (Exception e) {}
  }

  private static synchronized void rememberPlan(Context ctx, String id, long at, String title, String body) {
    try {
      SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      JSONArray arr = new JSONArray(sp.getString("plan", "[]"));
      JSONArray out = new JSONArray();
      for (int k = 0; k < arr.length(); k++) {
        JSONObject o = arr.optJSONObject(k);
        if (o != null && !id.equals(o.optString("id"))) out.put(o);
      }
      JSONObject n = new JSONObject();
      n.put("id", id);
      n.put("at", at);
      n.put("title", title == null ? "" : title);
      n.put("body", body == null ? "" : body);
      out.put(n);
      sp.edit().putString("plan", out.toString()).apply();
    } catch (Exception e) {}
  }

  private static synchronized void removePlan(Context ctx, String id) {
    try {
      SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      JSONArray arr = new JSONArray(sp.getString("plan", "[]"));
      JSONArray out = new JSONArray();
      for (int k = 0; k < arr.length(); k++) {
        JSONObject o = arr.optJSONObject(k);
        if (o != null && !id.equals(o.optString("id"))) out.put(o);
      }
      sp.edit().putString("plan", out.toString()).apply();
    } catch (Exception e) {}
  }

  // 재부팅·앱 업데이트 뒤 아직 지나지 않은 예약을 다시 잡는다
  public static void rescheduleAll(Context ctx) {
    try {
      SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      JSONArray arr = new JSONArray(sp.getString("plan", "[]"));
      long now = System.currentTimeMillis();
      java.util.List<JSONObject> future = new java.util.ArrayList<>();
      for (int k = 0; k < arr.length(); k++) {
        JSONObject o = arr.optJSONObject(k);
        if (o != null && o.optLong("at", 0) > now + 1000) future.add(o);
      }
      sp.edit().putString("plan", "[]").apply();
      for (JSONObject o : future) {
        scheduleAlarm(ctx, o.optString("id"), o.optLong("at"), o.optString("title"), o.optString("body"));
      }
    } catch (Exception e) {
      android.util.Log.w("RakHome", "rescheduleAll failed: " + e.getMessage());
    }
  }

  @Override
  public void onReceive(Context ctx, Intent intent) {
    try {
      if (intent == null) return;
      String action = intent.getAction();
      if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
        rescheduleAll(ctx);
        return;
      }
      String id = intent.getStringExtra("id");
      String title = intent.getStringExtra("title");
      String body = intent.getStringExtra("body");
      // v1.2.1: 수신 시점에도 조용한 시간(22:00~08:00)이면 알리지 않고 다음 08:00로 미룬다(도즈 지연으로 늦게 깨어난 경우 보호)
      java.util.Calendar nowC = java.util.Calendar.getInstance();
      int hh = nowC.get(java.util.Calendar.HOUR_OF_DAY);
      if (hh >= 22 || hh < 8) {
        java.util.Calendar t = java.util.Calendar.getInstance();
        if (hh >= 22) t.add(java.util.Calendar.DAY_OF_YEAR, 1);
        t.set(java.util.Calendar.HOUR_OF_DAY, 8); t.set(java.util.Calendar.MINUTE, 0); t.set(java.util.Calendar.SECOND, 0); t.set(java.util.Calendar.MILLISECOND, 0);
        if (t.getTimeInMillis() <= System.currentTimeMillis()) t.add(java.util.Calendar.DAY_OF_YEAR, 1);
        if (id != null && !id.isEmpty()) scheduleAlarm(ctx, id, t.getTimeInMillis(), title, body);
        return;
      }
      postNotification(ctx, reqCode(id), title, body);
      if (id != null && !id.isEmpty()) removePlan(ctx, id);
    } catch (Exception e) {
      android.util.Log.w("RakHome", "onReceive failed: " + e.getMessage());
    }
  }
}
