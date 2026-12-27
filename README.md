# DM Studio

내 컴퓨터에서 실행하는 Instagram 댓글·DM 자동화 도구입니다. 프로페셔널 계정 한 개에 연결해 게시글과 릴스마다 다른 댓글 조건, 팔로우 안내와 최종 메시지를 설정합니다. 각 운영자가 본인의 Meta 앱, 계정, 서버로 설치합니다.

- 썸네일로 게시물을 고르고 전체 댓글 또는 키워드 조건을 설정합니다.
- 팔로우가 확인된 사람에게만 최종 메시지를 보냅니다. 조회할 수 없으면 안내를 보낸 뒤 정해진 DM 답장이 왔을 때 다시 확인합니다.
- 화면에서 미리 대화를 시험할 수 있습니다. 발송은 각 자동화의 스위치를 켜고 저장을 확인한 뒤 시작됩니다.
- 첫 DM을 보낸 뒤 원댓글에 답할 수 있습니다. 게시물별로 **공개 대댓글**을 켜고 문구를 여러 개 적으면 그중 하나를 무작위로 골라 게시합니다.
- 로그인과 메시지 전송은 Meta의 공식 API를 사용합니다. 별도 npm 패키지 설치가 필요 없습니다.

[설치용 ZIP 다운로드](https://github.com/codingbyTaekong/dm-studio/releases/latest/download/dm-studio.zip) · [릴리스 노트](https://github.com/codingbyTaekong/dm-studio/releases) · [보안과 데이터 관리](SECURITY.md)

## 1. 로컬에서 시작

[Node.js](https://nodejs.org/) 24를 권장합니다. 최소 버전은 22.16입니다. 내려받은 파일의 압축을 풀고 `package.json`이 있는 폴더에서 실행하세요.

```sh
node --version
npm test
npm start
```

[관리 화면](http://127.0.0.1:4310/)에서 예시 메시지를 바꾸거나 **팔로워**, **미팔로워**를 눌러보세요. 이 단계에서는 계정이나 터널이 필요 없습니다. 터미널을 닫거나 Ctrl+C를 누르면 서버가 종료됩니다.

## 2. 외부 연결 준비

[연결 설정](http://127.0.0.1:4310/#settings)에서 다음 두 방법 중 하나를 사용합니다.

### ngrok 사용

1. [ngrok CLI](https://ngrok.com/download)를 설치하고 [대시보드의 안내](https://dashboard.ngrok.com/get-started/your-authtoken)에 따라 본인 컴퓨터에서 인증합니다. 인증 값은 프로젝트에 넣지 마세요.
2. [내 도메인](https://dashboard.ngrok.com/domains)에서 고정 주소를 복사합니다. 연결 설정에 `https://`를 포함한 주소를 입력하고 **ngrok 시작**을 누릅니다. 다음 실행부터 자동 연결됩니다.
3. 실행 파일을 찾지 못하면 `.env.example`을 `.env`로 복사하고 `NGROK_BIN`에 실행 파일의 절대 경로를 지정한 뒤 재시작하세요. macOS의 Homebrew 및 Linux의 기본 설치 경로를 자동 탐색합니다. Windows에서는 ngrok.exe 전체 경로를 지정하세요.

무료 ngrok에서는 브라우저에 처음 접속할 때 확인 화면이 보일 수 있습니다. [무료 요금제 제한](https://ngrok.com/docs/pricing-limits/free-plan-limits)을 확인하세요.

### 별도 HTTPS 주소 사용

고정 도메인과 HTTPS 리버스 프록시가 있다면 공개 주소를 같은 컴퓨터의 `127.0.0.1:4311`에 연결하세요. `.env`에 `PUBLIC_URL=https://dm.example.org`처럼 본인 주소를 설정한 뒤 재시작합니다. 내장 ngrok은 꺼집니다. **관리 포트 4310은 외부에 공개하지 마세요.**

## 3. Meta 앱을 한 번 설정하기

본인이 관리하는 Instagram 비즈니스 또는 크리에이터 계정과 Meta 앱이 필요합니다. Meta가 요구하는 계정 역할과 비즈니스 포트폴리오도 준비하세요. 개인용 일반 계정은 먼저 프로페셔널 계정으로 전환해야 합니다.

1. [Meta 앱 대시보드](https://developers.facebook.com/apps/)에서 앱을 생성하고 **Instagram에서 메시지 및 콘텐츠 관리** 이용 사례를 선택합니다.
2. **API setup with Unified login**에서 구성을 만듭니다. 게시물 목록에 `instagram_basic`, 댓글 처리에 `instagram_manage_comments`, 메시지와 팔로우 확인에 `instagram_manage_messages`를 사용합니다. 광고 계정과 콘텐츠 게시 권한은 이 기능에 필요하지 않습니다.
3. DM Studio의 **연결 설정**에서 아래 URL을 복사해 Meta에 등록합니다. 경로와 마지막 슬래시까지 정확히 일치해야 합니다.

| Meta 설정 | 등록할 값 |
| --- | --- |
| 로그인 리디렉션 URL | 공개 주소 뒤에 `/auth/callback` |
| Instagram 웹훅 콜백 URL | 공개 주소 뒤에 `/webhook` |
| 웹훅 인증 토큰 | DM Studio에서 **토큰 복사**로 얻은 값 |
| 웹훅 필드 | `comments`, `messages` |

4. 로컬 관리 화면에 본인 Instagram 사용자 이름, Meta 앱 ID, 구성 ID와 앱 시크릿을 입력합니다. **Meta로 로그인**을 누르고 새 탭에서 대상 계정과 권한을 확인합니다. 시크릿을 채팅이나 저장소에 올리지 마세요.
5. 서버가 인증 코드를 토큰으로 교환하고 계정과 비즈니스 ID를 확인한 뒤 두 필드를 계정에 구독합니다. 설정이 완료되면 같은 계정의 재인증에는 **Meta로 다시 연결**을 사용합니다. 인증 상태는 한 번만 유효하며 10분 후 만료됩니다. 토큰이 만료되거나 권한이 회수되면 다시 연결하세요. 자동 갱신은 지원하지 않습니다.

다른 계정은 별도 설치에서 운영하세요. 기존 Instagram 단독 로그인 앱은 **Instagram 로그인 (직접 입력)**에서 토큰을 등록하고 **계정 웹훅 구독**을 누릅니다. 로그인 방식마다 ID, 토큰과 시크릿이 다릅니다.

[통합 로그인 문서](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started)와 [권한 목록](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/permissions)을 함께 참조하세요.

## 4. 게시와 실제 수신 확인

- 앱 생성·게시, 권한 심사, 비즈니스 인증은 Meta에서 운영자가 직접 진행합니다. 앱 게시나 샘플 수신만으로 일반 사용자의 댓글 수신이 보장되지 않습니다. [Instagram 웹훅 요건](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup/)에서 공개 계정, 댓글 알림의 고급 액세스, 운영 환경의 비즈니스 인증 요건을 확인하세요. [앱 검수 안내](https://developers.facebook.com/documentation/instagram-platform/app-review)도 확인하세요.
- `public/privacy.html`과 `public/data-deletion.html`은 운영자용 예시입니다. 처리 항목, 실제 연락처, 중계 서비스, 보관 기간과 적용 요건을 검토해 수정하세요. `.env`에 `NOTICE_CONTACT`로 관리 계정 이름(@ 제외), `NOTICE_DATE`로 시행일(YYYY-MM-DD)을 모두 지정하면 재시작 후 `/privacy`와 `/data-deletion`이 공개됩니다. 기본값은 비공개입니다. 이때 공개 안내의 연락처는 삭제 DM을 받을 연결 계정과 일치해야 합니다.
- 자동 발송을 끈 채 Meta 대시보드에서 테스트 알림을 전송하세요. **마지막 서명 확인**에 표시됩니다. 실제 수신은 다른 계정의 댓글과 짧은 DM으로 **내 계정 수신 확인**에서 점검합니다. 수신 시각은 서버를 재시작하면 초기화됩니다.

## 5. 첫 자동화 만들기

1. **새 자동화 → 게시물 선택**에서 썸네일을 고릅니다. 선택한 게시물 하나당 하나의 자동화를 저장할 수 있습니다. 직접 입력에는 Instagram API의 숫자 미디어 ID가 필요합니다.
2. 모든 댓글 또는 쉼표로 구분한 키워드를 선택합니다. 팔로우 안내, 답장 문구, 최종 DM을 입력하세요. 안내 끝에는 답장 요청이 자동으로 붙습니다.
   - **공개 대댓글**은 게시물마다 선택할 수 있으며 기본값은 꺼짐입니다. 켜면 문구를 한 줄에 하나씩, 최대 10개까지 입력할 수 있습니다. 각 문구는 200자 이내로 작성하고, 공개하면 안 되는 정보나 자료 링크는 넣지 마세요.
   - 첫 안내 DM 또는 첫 최종 DM의 발송이 성공하면 원댓글에 무작위 문구 하나를 남깁니다. 대댓글에 다시 답하거나 후속 DM에 맞춰 반복 게시하지 않습니다. **발송 기록**에서 대댓글 결과를 별도로 확인하세요. 게시 여부가 불분명하면 자동으로 재시도하지 않습니다.
3. 미리보기를 확인하고 **자동 발송**을 켠 뒤 저장합니다. 테스트 중에는 전용 키워드를 권장합니다. 과거 댓글을 일괄 처리하지 않습니다.
4. **발송 기록**에서 결과를 확인하세요. 동일한 발송 요청의 결과가 불명확하면 자동 재전송을 보류합니다. 중지하려면 **내 자동화**에서 해당 스위치를 끄고 저장하세요.

댓글만으로는 [프로필 조회 동의](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/messaging-api/user-profile)가 없어 이미 팔로워여도 안내가 먼저 갈 수 있습니다. 팔로우한 뒤 안내받은 문구로 답장해야 다시 확인합니다. [비공개 답장](https://developers.facebook.com/documentation/instagram-platform/private-replies)과 메시지 발송 제한을 준수하세요.

## 6. 컴퓨터 부팅 시 자동 시작

압축을 푼 폴더를 계속 사용할 로컬 경로에 놓고 `npm start`로 동작을 확인합니다. 직접 실행하던 터미널에서 Ctrl+C로 서버를 종료한 뒤 등록하세요. 실행 중인 서버와 같은 포트를 중복 사용할 수 없습니다. 관리 화면은 서버 시작 후 [브라우저에서 열기](http://127.0.0.1:4310/)로 접속합니다.

| 작업 | macOS | Windows | 공통 터미널 명령 |
| --- | --- | --- | --- |
| 설치 전 확인 | 터미널 | 터미널 | `npm run boot:check` |
| 부팅 자동 시작 등록 | `부팅 자동 시작 설치.command` | `부팅 자동 시작 설치.cmd` | `npm run boot:install` |
| 상태 확인 | `부팅 자동 시작 상태.command` | `부팅 자동 시작 상태.cmd` | `npm run boot:status` |
| 해제 및 중지 | `부팅 자동 시작 해제.command` | `부팅 자동 시작 해제.cmd` | `npm run boot:remove` |

### macOS

- 설치·해제 파일을 로그인한 계정에서 실행하고 **macOS의 관리자 인증 창**에서 승인하세요. 터미널 명령에는 sudo를 붙이지 않습니다. 실행 권한이 빠졌다면 위 표의 npm 명령을 사용하세요.
- [LaunchDaemon](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html)이 `/Library/LaunchDaemons/local.dmstudio.selfhosted.plist`에 등록됩니다. 서버는 설치한 사용자 권한으로 실행됩니다. FileVault가 시동 디스크를 잠근 경우 잠금 해제 후 macOS가 시작되어야 동작합니다.
- 오류는 `.local/error.log`에서 확인합니다. macOS가 폴더 접근을 제한하면 사용자의 홈 폴더 아래 별도 경로에서 설치하세요. 부팅 서비스가 실행되면 기존 로그인 항목을 따로 백업합니다.

### Windows

- Windows PowerShell 5.1과 작업 스케줄러가 필요합니다. 자신의 Windows 계정으로 **설치.cmd와 해제.cmd를 우클릭하여 관리자 권한으로 실행**하세요. 터미널에서는 관리자 권한으로 연 창에서 프로젝트 경로로 이동한 뒤 위 npm 명령을 실행합니다.
- 부팅 시 로그인 전에도 실행하도록 [Windows 작업 스케줄러](https://learn.microsoft.com/en-us/powershell/module/scheduledtasks/register-scheduledtask)에 설치한 사용자 계정을 등록합니다. Windows 자격 증명 창에는 현재 계정의 암호를 입력합니다. Windows Hello PIN은 사용할 수 없습니다. 암호를 코드나 설정 파일에 기록하지 않습니다. 계정 암호가 바뀌면 기존 작업을 해제한 뒤 다시 설치하세요.
- 등록된 작업은 일반 사용자 권한으로 실행됩니다. 작업 이름은 `DM Studio - 사용자 SID`입니다. Node.js와 ngrok은 같은 계정에서 접근할 수 있는 경로에 설치하세요. 다른 관리자 계정으로 실행하면 원래 계정의 설정을 사용할 수 없습니다. 조직의 스크립트 실행 정책이 차단한다면 관리자에게 문의하세요.
- 설치 확인은 `npm run boot:status`와 작업 스케줄러의 마지막 실행 결과를 사용하세요.

### 로그인할 때만 실행하려면

로그인 시 자동 시작은 `npm run service:install`, 확인은 `npm run service:status`, 해제는 `npm run service:remove`를 사용합니다. Windows에서는 별도 암호를 등록하지 않는 방식입니다. PC 정책에 따라 작업 등록 권한이 필요할 수 있습니다. 실행 방식을 바꾸기 전에 기존 방식부터 해제하세요. 자동 시작 해제 시 데이터와 자동화는 유지됩니다.

## 운영

- 컴퓨터가 켜져 있고 인터넷에 연결돼 있어야 합니다. 터널을 관리 화면에서 시작했다면 서버가 다시 시작될 때 자동 연결합니다. 운영 중에는 설치 경로와 Node.js 경로를 유지하세요. 옮기기 전에는 등록을 해제하고 새 위치에서 다시 설치합니다.
- 같은 네트워크에서 서버의 SSH 접속 권한이 있다면 `ssh -NT -L 127.0.0.1:14310:127.0.0.1:4310 사용자@서버`로 연결한 뒤 [원격 관리](http://127.0.0.1:14310/)를 엽니다. 서버와 클라이언트에서 동일한 설치 데이터를 봅니다.
- 서버에는 운영자용 로그인 화면이 따로 없습니다. 신뢰하는 단일 사용자의 컴퓨터에서 실행하세요. 저장 파일, 로그, 삭제 절차는 [보안과 데이터 관리](SECURITY.md)를 참조하세요.
- 개발과 검증에는 `npm test`를 사용합니다. 테스트는 임시 데이터와 모의 API로 실행되며 실제 DM을 발송하지 않습니다.

MIT 라이선스. Meta 또는 Instagram과 제휴하지 않은 독립 프로젝트입니다.
