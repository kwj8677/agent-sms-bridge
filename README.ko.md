# Agent SMS Bridge

[English](README.md) · [빠른 시작](#빠른-시작) · [HTTP API](#http-api) · [배포](#배포)

에이전트가 문자 초안을 큐에 넣으면 휴대폰에서 내용을 검토하고 한 번 탭해 문자 앱을 엽니다. **전송은 사용자가 직접 누릅니다.**

Node.js 내장 모듈만 쓰는 1인용 HTTP 서버와 CLI입니다. WDA나 통신사 게이트웨이를 통한 자동 발송 기능은 없습니다. 수신 문자는 별도 기기 자동화가 API로 전달해야 합니다.

```mermaid
flowchart LR
  A[Agent / CLI] -->|Bearer · queue, list, ack| B[Node HTTP]
  D[Device automation] -->|Bearer · POST inbox| B
  B -->|Read / write| F[(JSON + JSONL)]
  A -->|Private signed URL| P[Phone browser]
  P -->|GET preview| B
  P -->|Tap sms:| M[Messages]
  M -->|User presses Send| S[Carrier]
```

## 빠른 시작

Node.js 22 이상과 npm이 필요합니다. 압축을 푼 폴더나 저장소에서 바로 실행할 수 있습니다. 기존 `.env`가 없는 새 폴더에서 아래 명령으로 비밀키를 만들고 서버를 켜 둡니다.

```sh
node -v
npm test
umask 077
node -e "console.log('SMS_TOKEN=' + require('node:crypto').randomBytes(32).toString('hex'))" > .env
node --env-file=.env server.mjs
```

같은 폴더에서 두 번째 POSIX 셸을 열고 더미 데이터로 확인합니다.

```sh
sms() { node --env-file=.env cli.mjs "$@"; }
sms queue --to 010-0000-0000 --text 'Hello from Example Shop' --note demo
sms list --limit 1
sms receive --sender 'Example Shop' --text 'Received'
sms inbox --limit 5
```

`queue`가 반환한 `{ok,id}`의 실제 ID를 셸 변수 `ID`에 넣습니다. `list`의 첫 항목에서 비공개 링크 `sendUrl`을 열어 초안을 확인합니다. 예제는 발송 없이 `failed`로 처리합니다. 빈 저장소로 시작했다면 마지막 목록에 `count: 0`이 나옵니다.

```sh
sms ack "$ID" --status failed
sms list
```

전역 명령으로 쓰려면 저장소에서 `npm install --global .`을 실행하고 두 셸에 `SMS_TOKEN`을 환경변수로 설정합니다. 서버는 `sms-bridge`로 실행하고 CLI 문법은 `sms-bridge-cli --help`로 확인합니다. 성공하면 JSON 한 줄을 출력하고 실패하면 표준 오류에 원인을 쓰고 코드 1로 종료합니다. `list`는 대기 목록을 읽고 `receive`는 수신 연동을 모의합니다. `ack ID --status sent|failed`로 처리 결과를 기록합니다. 시간 초과가 나면 다시 등록하기 전에 목록부터 확인하세요.

## 휴대폰에서 열기

루프백 주소는 링크를 여는 기기 자신을 가리킵니다. 서버 앞에 신뢰하는 HTTPS 리버스 프록시를 두고 `/sms-bridge/` 경로를 그대로 로컬 서버로 전달합니다. `SMS_URL=https://sms.example.invalid`의 도메인을 실제 접속 주소로 바꿉니다. 서버를 다시 켜고 `list`로 받은 항목별 `sendUrl`만 비공개로 전달합니다. **Open Messages**를 누르면 문자 앱이 열립니다. 번호와 본문을 확인하고 직접 보낸 뒤 CLI에서 `sent` 또는 `failed`로 기록합니다.

미리보기는 Apple 계열 사용자 에이전트에 `sms:number&body=…`를, 나머지에 `sms:number?body=…`를 씁니다. OS와 브라우저에 따라 본문이 비면 미리보기에서 복사하세요. 데스크톱이나 앱 내 브라우저는 문자 앱을 열 수 없을 수도 있습니다. 페이지를 열어도 처리 상태는 바뀌지 않습니다. 서버는 배달 여부나 취소를 감지할 수 없고 두 사람이 같은 초안을 열어 보내는 일도 막지 못합니다. 전송 시 통신 요금이 발생할 수 있습니다.

## 설정

| 변수 | 기본값 | 용도 |
| --- | --- | --- |
| `SMS_TOKEN` | 필수 | 영문 대소문자, 숫자, `_`, `-`로 구성한 32~256자. 위 명령으로 무작위 32바이트를 생성하세요. |
| `SMS_HOST` | `127.0.0.1` | 서버 수신 주소 |
| `SMS_PORT` | `8080` | 수신 포트 |
| `SMS_URL` | `http://127.0.0.1:8080` | CLI 접속 및 미리보기 기준 주소. 기본 포트는 `SMS_PORT`를 따릅니다. 경로, 인증 정보, 쿼리, 프래그먼트는 제외합니다. |
| `SMS_STATE_DIR` | `~/.local/state/agent-sms-bridge` | XDG 설정 시 `$XDG_STATE_HOME/agent-sms-bridge`. 전용 비공개 폴더를 쓰세요. |

[설정 예시](.env.example)에서 필요한 값만 복사합니다. Node는 `--env-file=.env`로 파일을 읽으며 이미 설정한 환경변수가 우선합니다.

## HTTP API

아래 경로는 모두 `/sms-bridge/`로 시작합니다. API 요청마다 `Authorization: Bearer $SMS_TOKEN`을 넣습니다. 미리보기에는 항목별 서명도 쓸 수 있습니다. POST 본문은 `Content-Type: application/json`인 JSON 객체로 최대 16 KiB입니다. 셸에 토큰을 환경변수로 설정한 경우 아래처럼 호출합니다.

```sh
curl -sS -H "Authorization: Bearer $SMS_TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"to":"010-0000-0000","text":"Hello"}' \
  http://127.0.0.1:8080/sms-bridge/outbox
```

| 메서드와 경로 | CLI | 입력 → 결과 |
| --- | --- | --- |
| `POST outbox` | `queue --to NUMBER --text TEXT [--note NOTE]` | `{to,text,note?}` → `{ok,id}` |
| `GET outbox?limit=N` | `list [--limit N]` | 대기 중인 초안을 등록순으로 반환. 기본 10건, 최대 100건. 항목은 `id,to,text,createdAt,smsUrl,sendUrl` |
| `GET send?id=…&k=…` | `sendUrl` 열기 | 대기 항목 한 건의 읽기 전용 HTML |
| `POST ack` | `ack ID --status sent` | `{id,status}` → `{ok,id,status}`. `sent` 또는 `failed`로 확정. 기록 보존 중 같은 결과를 반복하면 성공 |
| `POST inbox` | `receive --sender NAME --text TEXT [--source SOURCE] [--receivedAt DATE]` | `{sender,text,source?,receivedAt?}` → `{ok,id}` |
| `GET inbox?limit=N` | `inbox [--limit N]` | 최근 등록순. 기본 20건, 최대 200건. 항목은 `id,sender,text,source,receivedAt` |

목록 응답은 `{ok:true,count,items}`입니다. 건수는 1부터 최대치까지로 제한하며 잘못된 값이나 안전한 정수 범위를 벗어난 값에는 기본값을 씁니다. `to`는 입력 최대 64자로 공백과 하이픈을 지운 뒤 맨 앞에 `+` 하나를 선택적으로 허용하고 숫자 8~20개를 받습니다. 본문은 공백만으로 채울 수 없으며 UTF-16 기준 최대 2,000자입니다. 메모는 최대 200자로 저장하며 목록과 미리보기에서 숨깁니다. 발신자는 최대 64자, 출처는 최대 32자이며 기본 출처는 `device`입니다. 날짜 또는 시간대를 포함한 ISO 시각(예 `2026-01-01T12:00:00Z`)을 씁니다. 생략하면 서버의 현재 UTC 시각을 기록합니다.

오류 응답은 `{ok:false,error}`입니다. **400** 입력 오류, **401** 인증 실패, **404** 없는 경로·항목 또는 종료된 미리보기, **409** 큐 포화 또는 처리 결과 충돌, **413** 본문 크기 초과, **415** 형식 오류, **500** 내부 오류입니다. CLI는 거절된 요청의 HTTP 상태를 표시합니다.

## 보안과 저장

- 서버 시작에 비밀키가 필요합니다. 길이가 같은 바이트열은 `timingSafeEqual`로 비교합니다. 토큰 소유자는 모든 데이터를 읽고 쓸 수 있습니다. URL, 채팅, 셸 기록, 로그에 토큰을 남기지 마세요. 에이전트에는 신뢰할 수 있는 클라이언트를 연결하세요. CLI 인자, JSON 출력, 프로세스 환경에 민감한 정보가 노출될 수 있습니다.
- `k`는 `send:`와 ID를 이어 붙여 토큰으로 서명한 HMAC-SHA256의 base64url 값입니다. 링크를 가진 사람은 누구나 처리 확정이나 키 교체 전까지 해당 번호와 본문을 반복해서 읽을 수 있습니다. 별도 로그인과 시간 만료는 없습니다. 처리 후 다시 열기는 차단되지만 열린 페이지와 복사한 본문, `smsUrl`은 남습니다. 키를 교체하려면 모든 클라이언트와 서버의 키를 바꾸고 서버를 다시 시작합니다.
- 루프백 밖에서는 TLS를 쓰고 프록시에서 접근과 요청 빈도를 제한하세요. 쿼리, 인증 헤더, 본문은 로그에서 제외하세요. 캐시 금지와 리퍼러 차단을 적용해도 브라우저 기록, 링크 미리보기, 스크린샷으로 내용이 유출될 수 있습니다.
- 로컬 디스크의 폴더 하나당 서버 한 개를 실행합니다. 새 폴더 권한은 0700, 평문 파일은 0600입니다. 작업을 순서대로 실행하고 같은 폴더의 임시 파일을 이름 변경으로 교체합니다. `inbox.jsonl`에 최근 수신 500건, `outbox.json`에 대기 500건과 최근 처리 100건을 보관합니다. 대기열이 차면 새 등록을 거절합니다. 삭제와 백업은 운영자가 관리합니다. 자동 재시도, 중복 제거, 사용자 격리, 분산 잠금 기능은 없습니다.

## 배포

같은 포트를 쓰는 빠른 시작 서버를 종료하고 아래 방식 중 하나를 선택합니다.

### Docker Compose

앞에서 만든 `.env`를 사용합니다. 호스트 루프백에만 포트를 열고 `down` 후에도 이름 있는 볼륨에 데이터를 보관합니다. 컨테이너는 일반 사용자로 실행됩니다. 외부에서 미리보기를 열려면 `.env`에 `SMS_URL`을 지정합니다.

```sh
docker compose up --build -d
docker compose exec -T bridge node cli.mjs list
docker compose down
```

### Docker

`docker build -t agent-sms-bridge .`로 빌드합니다. 컨테이너 내부의 수신 주소 설정을 위해 아래 명령에서는 토큰만 담은 `.env`를 씁니다.

```sh
docker run --rm --env-file .env -p 127.0.0.1:8080:8080 \
  -v messages:/data agent-sms-bridge
```

### systemd 사용자 서비스

`~/agent-sms-bridge`에 코드와 소유자 전용 `.env`를 둡니다. `command -v node` 결과에 맞춰 [유닛 파일](deploy/sms-bridge.service)의 실행 파일 경로를 수정합니다.

```sh
mkdir -p ~/.config/systemd/user
cp deploy/sms-bridge.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now sms-bridge
systemctl --user status sms-bridge
```

## 검증

`npm test`는 임시 저장소와 루프백 HTTP를 사용합니다. 포트 열기가 EPERM으로 거절되면 그 사실을 출력하고 메모리 스트림에서 Node HTTP와 동일한 CLI 명령 처리 함수를 실행합니다. 실제 문자는 발송하지 않습니다. 실기기에서는 각 폰에서 더미 링크를 열고 번호와 본문을 확인한 뒤 취소합니다. `failed` 처리 후 링크를 새로 열면 404가 나와야 합니다.

[MIT](LICENSE)
