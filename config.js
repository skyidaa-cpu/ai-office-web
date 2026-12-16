// AI 비서실 대시보드 공개 설정
// 여기에는 공개 값 2가지만 넣습니다. 비밀값(공용 키·세션 시크릿 등)은 절대 넣지 마세요.
window.AI_OFFICE_CONFIG = {
  // Google Cloud OAuth "웹 애플리케이션" 클라이언트 ID (공개 값)
  // Render 환경변수 GOOGLE_CLIENT_ID 와 같은 값을 넣습니다.
  GOOGLE_CLIENT_ID: "REPLACE_WITH_YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com",

  // Render에 배포한 ai-office-relay 주소 (끝에 / 없이)
  // 예: "https://ai-office-relay.onrender.com"
  RELAY_URL: "REPLACE_WITH_YOUR_RELAY_URL",
};
