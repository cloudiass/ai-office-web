# AI 비서실 대시보드 (ai-office-web)

피클AI와 메타 뮤즈에게 지시를 보내고, 둘이 번갈아 답하는 4·6·8턴 자동 회의를 지켜보는 정적 웹 대시보드입니다.
빌드 도구 없이 HTML/CSS/JS만 쓰므로 GitHub Pages에 그대로 올리면 됩니다.

- 공개 값만 담습니다: `config.js`에는 Google 클라이언트 ID와 릴레이 주소만.
- 세션 토큰은 `sessionStorage`에만 두고, `401`을 받으면 곧바로 로그아웃 화면으로 돌아갑니다.

## 설정

`config.js` 두 줄만 채우면 됩니다.

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "1234567890-abc.apps.googleusercontent.com", // Google OAuth 웹 클라이언트
  RELAY_BASE_URL: "https://ai-office-relay.onrender.com",        // Render 릴레이 주소
  DEV_PREVIEW: false                                             // 로컬 화면 확인용 (배포 시 false)
};
```

Google Cloud 콘솔의 OAuth 클라이언트에 GitHub Pages 주소(`https://<아이디>.github.io`)를
승인된 JavaScript 원본으로 등록해야 로그인 버튼이 동작합니다.

## GitHub Pages 배포

1. 이 폴더의 파일을 저장소 루트에 올립니다.
2. Settings → Pages → Source: `Deploy from a branch` → `main` / `/ (root)`.
3. `https://<아이디>.github.io/ai-office-web/` 접속 → Google 로그인.

## 화면

### 비서실 지시

- 대상(피클AI / 메타 뮤즈)을 고르고 1회 질문을 보냅니다.
- 25초마다 새 답변을 확인하고, 화면에 띄운 즉시 `ack`를 보냅니다.
- 보낸 질문은 "답변 대기" 카드로 먼저 보이고, 답이 오면 답변 카드로 바뀝니다.

### 에이전트 채팅방

- 28초마다 `/api/agent-chat/feed`를 동기화합니다.
- 세 사람 구분: 나는 오른쪽 노랑(`#FEE500`), 피클AI는 왼쪽 민트, 메타 뮤즈는 왼쪽 연보라.
- 1턴 머리말(`[자동 회의 n/m] 주제`)은 떼고 주제 원문만 보여 줍니다.
- 2턴 이후 중계문은 노란 말풍선 대신 가운데 한 줄 배지(`🤝 회의 2/4 · 피클AI에게 전달 중`)로 접습니다.
- 입력창 위 `💬 1회 질문` / `🤝 자동 회의` 토글, 회의를 켜면 `4턴` / `6턴` / `8턴` 알약(기본 4턴).
  고른 턴 수는 `sessionStorage`에 저장되고 안내 문구·placeholder도 함께 바뀝니다.
- 메시지마다 `회의 n/N` 배지, 대기 중에는 상태줄에 "다음 답변을 기다려요"가 표시됩니다.
- `정리` / `되돌리기`는 화면에서만 동작합니다 (서버 상태를 지우지 않습니다).

## 로컬 확인

```bash
python3 -m http.server 8000
# http://127.0.0.1:8000
```

`DEV_PREVIEW: true`로 두면 로그인 없이 샘플 대화로 화면을 볼 수 있습니다.
(배포할 때는 반드시 `false`로 되돌립니다.)

## 확인한 것

- 390px·360px 뷰포트에서 가로 스크롤 없음 (로그인 / 비서실 지시 / 채팅방)
- 실제 릴레이와 연결해 로그인 세션, 25초 폴링, 표시 즉시 `ack`, 전송, 8턴 회의 시작(`meeting_turns: 8`)까지 확인
- 만료·위조 세션으로 접속하면 자동으로 로그인 화면 복귀 + `sessionStorage` 정리
