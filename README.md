# 락홈(RakHome) Android APK

부부 2인 전용 생활관리 PWA **락홈(RakHome) v1.2.2**의 Android 설치 파일(APK) 빌드 저장소입니다.

- 웹 앱: https://bluerak2.github.io/rakhome/
- 이 저장소에는 앱 코드와 공개 웹 자산(`www/`)만 있으며 **개인정보·실데이터는 없습니다.** (초기 데이터는 비공개 시드 JSON을 앱 설정에서 직접 불러옵니다.)
- 빌드: GitHub Actions `.github/workflows/build-apk.yml` — Capacitor 6 WebView 래퍼, 앱 ID `app.rakhome.couple`, 앱 이름 `락홈`, 버전 `1.2.2`(versionCode 122).
- v1.2.2 Android: **홈 화면 네이티브 위젯** — `RakHomeWidgetProvider`(AppWidgetProvider, `res/xml/rakhome_widget_info.xml` · `res/layout/widget_rakhome.xml` · `widget_bg_light/dark` · `values/values-night`)를 매니페스트에 `android:label="락홈 요약"` + `APPWIDGET_UPDATE` + `android.appwidget.provider`로 등록. 2×2 기본·가로/세로 리사이즈·30분 주기·`previewLayout` 미리보기, 탭하면 `MainActivity` 실행(`PendingIntent.FLAG_IMMUTABLE | FLAG_UPDATE_CURRENT`). `window.RakHomeWidget` 브리지(`isSupported` · `update(json)` → SharedPreferences `rakhome_widget` 저장 + `updateAll` 즉시 갱신)로 JS(`js/widget-sync.js`, 0.8초 debounce)가 남은 생활비·하루 예산·남은 일수·대표 D-day·오늘 일정 수·소비기한 임박 수·테마(dark/light)·포인트 색(코랄/에메랄드)을 푸시. 기본 레이아웃·미리보기에는 중립 문구(`남은 생활비`, `—원`, `앱을 열어 확인`)만 있다.
- v1.2.1 Android: 화이트 배경 새 집 런처 아이콘 + Good Lock Theme Park `유리(Glass)`/`모노크롬` 대응 adaptive icon 3레이어(`background @color #FFFFFF`, 밀도별 투명 RGBA `ic_launcher_foreground`, `ic_launcher_monochrome`, 레거시 화이트/라운드, `mipmap-anydpi-v26` XML, `roundIcon`). `window.RakHomeNotify` 브리지(권한·`showNow`·`schedule`·`cancel`·`cancelAll`) + `RakHomeNotifyReceiver`/`RakHomeNotifyBoot`(AlarmManager `setAndAllowWhileIdle`, 부팅·업데이트 재예약, 22:00~08:00 조용한 시간 가드) + `POST_NOTIFICATIONS`/`RECEIVE_BOOT_COMPLETED`.
- v1.1.2 Android 보강: `MainActivity.rakhome.java`에 파일 저장 다리(`RakHomeSave.saveBase64` → MediaStore `Downloads/RakHome`, 옛 기기·실패 시 공유 시트)와 `DownloadListener`를 추가해 **JSON 백업 내보내기·폴라로이드 PNG 저장**이 WebView에서도 실제로 저장됩니다. 사진 고르기 `content://` 캐시 복사는 단일 백그라운드 스레드에서 처리하고 취소·오류를 포함한 모든 경로에서 콜백을 보장합니다.
- 서명: 릴리스 키스토어는 저장소에 커밋하지 않고 GitHub Actions Secrets(`RAKHOME_KEYSTORE_B64`, `RAKHOME_STORE_PASSWORD`, `RAKHOME_KEY_ALIAS`, `RAKHOME_KEY_PASSWORD`)로만 주입해 `assembleRelease`로 서명합니다. 시크릿이 없으면 디버그 서명으로 폴백합니다.
- 릴리스: https://github.com/bluerak2/rakhome-app/releases
