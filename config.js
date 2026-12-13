/* AI 비서실 대시보드
   공개 값만 둔다. 비밀값(공용 키·세션 시크릿)은 절대 넣지 않는다. */
window.AI_OFFICE_CONFIG = {
  // Google OAuth 웹 클라이언트 ID (예: 1234567890-abc.apps.googleusercontent.com)
  GOOGLE_CLIENT_ID: "",

  // Render 릴레이 주소 (예: https://ai-office-relay.onrender.com)
  RELAY_BASE_URL: "",

  // 로컬에서 화면만 확인할 때 true (샘플 데이터로 열림, 배포 시 false)
  DEV_PREVIEW: false
};
