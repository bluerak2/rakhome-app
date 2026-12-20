# 락홈(RakHome) Android APK

부부 2인 전용 생활관리 PWA **락홈(RakHome) v1.1.2**의 Android 설치 파일(APK) 빌드 저장소입니다.

- 웹 앱: https://bluerak2.github.io/rakhome/
- 이 저장소에는 앱 코드와 공개 웹 자산(`www/`)만 있으며 **개인정보·실데이터는 없습니다.** (초기 데이터는 비공개 시드 JSON을 앱 설정에서 직접 불러옵니다.)
- 빌드: GitHub Actions `.github/workflows/build-apk.yml` — Capacitor 6 WebView 래퍼, 앱 ID `app.rakhome.couple`, 앱 이름 `락홈`, 버전 `1.1.2`(versionCode 112).
- v1.1.2 Android 보강: `MainActivity.rakhome.java`에 파일 저장 다리(`RakHomeSave.saveBase64` → MediaStore `Downloads/RakHome`, 옛 기기·실패 시 공유 시트)와 `DownloadListener`를 추가해 **JSON 백업 내보내기·폴라로이드 PNG 저장**이 WebView에서도 실제로 저장됩니다. 사진 고르기 `content://` 캐시 복사는 단일 백그라운드 스레드에서 처리하고 취소·오류를 포함한 모든 경로에서 콜백을 보장합니다.
- 서명: 릴리스 키스토어는 저장소에 커밋하지 않고 GitHub Actions Secrets(`RAKHOME_KEYSTORE_B64`, `RAKHOME_STORE_PASSWORD`, `RAKHOME_KEY_ALIAS`, `RAKHOME_KEY_PASSWORD`)로만 주입해 `assembleRelease`로 서명합니다. 시크릿이 없으면 디버그 서명으로 폴백합니다.
- 릴리스: https://github.com/bluerak2/rakhome-app/releases
