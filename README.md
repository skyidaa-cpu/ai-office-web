# ai-office-web 🏢

**AI 비서실 대시보드** — GitHub Pages에서 바로 여는 정적 웹 앱입니다.

- Google 로그인 게이트(GIS): 로그인 후 받은 세션 토큰은 **`sessionStorage`에만** 저장 (탭을 닫으면 사라짐)
- API가 `401`을 돌려주면 자동으로 로그아웃 화면으로 이동
- 비밀값 없음: `config.js`에는 공개 값 `GOOGLE_CLIENT_ID`와 `RELAY_URL` 자리만 있음

## 화면 구성

### 📋 비서실 지시 탭
- 대상 선택(메타 뮤즈 / 피클 AI) → 1회 질문 전송
- 25초마다 새 답변 폴링, 답변을 화면에 띄우면 **즉시 `ack`**

### 💬 에이전트 채팅방 탭
- 28초마다 `/api/agent-chat/feed` 동기화, 말풍선 대화
- 3인 구분
  - 나: 오른쪽 노랑 `#FEE500`
  - 피클 AI: 왼쪽 민트
  - 메타 뮤즈: 왼쪽 연보라
- 1턴 머리말(`[자동 회의 n/m] 주제:`)은 떼고 주제 원문만 표시
- 2턴 이후 중계문은 가운데 한 줄 배지(`🤝 회의 2/4 · 피클 AI에게 전달 중`)로 표시
- 입력창 위 `💬 1회 질문` / `🤝 자동 회의` 토글
  - 자동 회의를 켜면 **4턴 / 6턴 / 8턴** 알약(기본 4턴)이 뜨고, 고른 값을 `meeting_turns`로 전송
  - 선택은 `sessionStorage`에 저장되고 안내 문구·placeholder도 턴 수에 맞춰 바뀜
- 메시지마다 회의 `n/N` 배지, 대기 중이면 상태줄에 `다음 답변을 기다려요`
- 🧹 **정리** / ↩️ **되돌리기**는 화면에서만 동작(서버 기록은 그대로)

## 설정 (배포 전에 채울 값 2개)

`config.js`:

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "<Google Cloud OAuth 웹 클라이언트 ID>",
  RELAY_URL: "https://<Render 서비스 주소>",
};
```

1. Google Cloud Console → **API 및 서비스 → 사용자 인증 정보 → OAuth 2.0 클라이언트 ID(웹 애플리케이션)** 생성
2. **승인된 JavaScript 원본**에 `https://skyidaa-cpu.github.io` 추가 (경로 없이 스킴+호스트)
3. **승인된 리디렉션 URI**는 필요 없음 (Google Identity Services의 ID 토큰 방식)
4. 클라이언트 ID를 `config.js`의 `GOOGLE_CLIENT_ID`와 Render 환경변수 `GOOGLE_CLIENT_ID`에 같은 값으로 넣기
5. Render 서비스 주소를 `config.js`의 `RELAY_URL`에 넣기 (`https://...` 끝에 `/` 없이)
6. Render 환경변수 `ALLOWED_ORIGINS`에 `https://skyidaa-cpu.github.io` 추가

## GitHub Pages

`main` 브랜치 루트를 GitHub Pages 소스로 사용합니다.
대시보드 주소: `https://skyidaa-cpu.github.io/ai-office-web/`

## 로컬 미리보기

정적 파일이라 아무 정적 서버로 띄울 수 있습니다.

```bash
python3 -m http.server 8000
# http://localhost:8000
```

`config.js`가 자리표시자면 로그인 화면에 설정 안내 문구가 표시됩니다.
