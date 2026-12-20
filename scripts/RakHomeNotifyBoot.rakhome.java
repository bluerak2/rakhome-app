package __PACKAGE__;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 락홈 v1.2.1 — 재부팅·앱 업데이트 뒤 예약 알림을 다시 잡는 수신기.
 * 예약 알람(PendingIntent)은 재부팅으로 사라지므로 SharedPreferences의 계획을 다시 등록한다.
 */
public class RakHomeNotifyBoot extends BroadcastReceiver {
  @Override
  public void onReceive(Context ctx, Intent intent) {
    try {
      if (intent == null) return;
      String a = intent.getAction();
      if (Intent.ACTION_BOOT_COMPLETED.equals(a) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) {
        RakHomeNotifyReceiver.rescheduleAll(ctx);
      }
    } catch (Exception e) {
      android.util.Log.w("RakHome", "boot reschedule failed: " + e.getMessage());
    }
  }
}
