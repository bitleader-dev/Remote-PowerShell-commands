# Remote PowerShell Commands — LLM 조작 가이드

> 이 문서는 사람이 아니라 LLM 이 읽는다. 사용자가 「원격PC 에서 이 세트 돌려줘」 · 「실패한 명령 로그 보여줘」 처럼 플러그인 조작을 요청하면, 이 문서대로 명령을 실행해 결과를 보고한다. 사람용 설명은 `docs/help.md` 다.

## 1. 무엇을 조작하는가

Orca 플러그인 `local.remote-ps`(이름 「Remote PowerShell Commands」)는 개발PC에서 원격PC(WinRM 또는 SSH)로 PowerShell 명령 목록(명령 세트, `.remoteps` 파일)을 차례로 실행하고 명령마다 판정한다. 대상은 원격PC 뿐이다.

조작 수단은 둘이다.

- **CLI(기본)** — `orca plugin dev request` 로 플러그인 워커 기능을 직접 부른다. 결과가 JSON 이라 판정이 정확하다. 2~9절.
- **화면 조작(보조)** — CLI 로 안 되는 것(파일 선택 창·관리자 확인 창·화면 확인)만 `orca computer` 로 실제 Orca 창을 조작한다. 10절.

## 2. 시작 전 확인 (매번)

```powershell
orca plugin list                                   # local.remote-ps ... running · dev 이어야 한다
orca plugin dev request local.remote-ps ping --json   # result.result.version 이 나오면 준비됨
```

- `ping` 결과의 `result.result.llmDoc` 이 이 문서(`docs\llm.md`)의 절대 경로, `result.result.root` 가 플러그인 폴더다. 문서 위치를 모르면 `ping` 을 부른 뒤 그 경로를 읽는다(플러그인 폴더 아래 `setup\`·`src\domain\fixtures\` 도 `root` 기준이다).

- `local.remote-ps` 가 없거나 `running` 이 아니면 아래 「dev load 설치」 를 한다. `disabled` 로만 보이면 `orca plugin enable local.remote-ps` 로 켠다(승인 필요면 같은 지문 절차).
- `orca plugin dev request` 는 개발 플러그인(dev load 한 것)에만 된다. 설치판 플러그인(`orca plugin install` — GitHub 주소든 로컬 폴더든)은 `Installed plugins are refused` 로 거부된다. 설치판(`bitleader-dev.remote-ps`)이 보이면 LLM 조작은 dev load 로 바꿔야 한다.
- Orca 앱이 떠 있어야 한다. 이 문서의 명령은 Orca 를 띄우거나 끄지 않는다.

### dev load 설치

```powershell
# 1. 소스 폴더 — 없으면 clone 한다(있으면 그 폴더를 쓴다)
git clone https://github.com/bitleader-dev/Remote-PowerShell-commands.git "<플러그인 폴더>"

# 2. 설치판이 있으면 지운다 — 키가 달라(bitleader-dev.remote-ps ↔ local.remote-ps) 둘 다 두면 패널이 둘이 된다
orca plugin uninstall bitleader-dev.remote-ps --json

# 3. 로드 — 코드를 실행하는 플러그인이라 처음엔 exit 3(approval_required) 로 끝난다
orca plugin dev load "<플러그인 폴더>" --json      # error.data.approvalFingerprint 가 지문

# 4. 지문을 사용자에게 보이고 승인을 받은 뒤 다시 로드한다
orca plugin dev load "<플러그인 폴더>" --approve <지문> --json

# 5. 확인
orca plugin list --json                               # local.remote-ps · isDev true · running
orca plugin dev request local.remote-ps ping --json   # result.result.version
```

- 설치판 제거(2)와 승인(4)은 사용자 확인을 받은 뒤 한다 — 혼자 승인하지 않는다.
- 저장소(PC 목록·비밀번호)는 플러그인 키마다 따로일 수 있다. 설치판에만 등록한 PC 는 dev 쪽에 없으므로 `pcs.list` 로 확인하고, 없으면 사용자에게 다시 등록하게 한다.
- 업데이트는 그 폴더에서 `git pull` — Orca 가 바뀐 파일을 다시 읽는다. 요구 권한이 늘었을 때만 3~4 를 다시 한다.
- 내리기: `orca plugin dev unload "<플러그인 폴더>"`.

## 3. 안전 규칙

**묻지 않고 해도 되는 것** — 읽기(`pcs.list`·`run.status`·`history.*`·`files.list`·`logs.*`·`sets.list`), 연결 확인(`pcs.test`), 전체 연결(`pcs.connectAll`), 개발PC WinRM 상태 읽기(`dev.winrmState`).

**실행 직전에 사용자 확인을 받는 것** — 무엇을·어느 PC 에·어떤 결과가 남는지 한 문장으로 말하고 답을 받은 뒤 실행한다.

| 동작 | 이유 |
|---|---|
| 원격PC 에서 세트 실행(`run.start`)·다시 실행(`run.retryFrom`·`run.skip`) | 원격PC 에 명령이 실제로 돈다 |
| 세트에 `reboot` 명령이 있거나 성공 종료코드에 3010·1641 이 있는 실행 | 대상 PC 가 재부팅된다 |
| 원격 파일·폴더 삭제(`files.remove`) | 되돌릴 수 없다 |
| 올리기(`files.upload`)로 원격의 같은 이름 덮어쓰기 | 원격 파일이 바뀐다 |
| PC 삭제·수정(`pcs.remove`·`pcs.update`) | 사용자의 PC 설정이 바뀐다 |
| SSH 호스트 키 기록 지우기(`pcs.forgetHostKey`) | 개발PC `known_hosts` 가 바뀌고, 다음 연결은 그 주소에서 응답한 장비의 키를 의심 없이 등록한다 |
| 원격PC 대상 콘솔 명령 중 상태를 바꾸는 것(설치·삭제·서비스·레지스트리) | 원격PC 가 바뀐다 |
| 세트 파일(.remoteps) 수정·삭제(`sets.remove`) | 사용자 파일이 바뀐다 |
| 개발PC WinRM 서비스 켜기·끄기(`pcs.winrm`) · 개발PC 설정(`pcs.devSetup`) | 개발PC 가 바뀌고 관리자 확인(UAC) 창이 뜬다 — 창은 사용자가 누른다 |

**범위 승인 — 같은 확인을 매번 받지 않는 방법.** 한 작업에서 위 동작을 여러 번 해야 하면(검증 반복·계획 여러 개) 처음에 한 번 범위로 묻고, 답을 받은 범위 안에서는 다시 묻지 않는다. 묻는 문면:

> `<PC 이름>`(`<pcId>`)에서 `<작업 이름>` 이 끝날 때까지 다음을 묻지 않고 해도 될까요? — 세트 실행(관리자·사용자 세션·SYSTEM) · 파일 올리기·덮어쓰기 · 테스트용 설치·제거 · 원격 콘솔의 상태 변경(서비스·레지스트리). 재부팅(세트의 `reboot`, 성공 코드 3010·1641)은 따로 묻습니다. 작업 폴더 밖 파일 삭제·PC 설정 변경은 포함하지 않습니다.

- 사용자가 고친 범위(예: 「설치는 되고 제거는 묻기」)를 그대로 지킨다. 범위는 그 PC·그 작업 동안만이다 — 다른 PC·다음 작업에는 다시 묻는다.
- 범위 밖 동작이 필요해지면 그 동작만 다시 묻는다. 재부팅은 범위 승인에 들어 있어도 실행 직전에 한 번 더 확인한다.
- 다른 세션에 일을 넘기면 받은 범위 문면을 그대로 함께 넘긴다 — 받은 세션이 다시 묻느라 멈추지 않게 한다.

**하지 않는 것**

- 비밀번호를 명령줄·`--data`·로그·파일에 쓰지 않는다. WinRM PC 추가·비밀번호 변경은 사용자가 패널에서 한다(SSH PC 는 비밀번호가 없어 CLI 로 추가할 수 있다 — 6절).
- 원격PC 실제 주소·계정·비밀번호를 레포 파일·커밋에 적지 않는다.
- 사용자가 만들지 않은 PC·파일·실행 기록을 지우지 않는다.
- 대상 PC 를 추측하지 않는다. 사용자가 PC 를 이름으로 말하면 `pcs.list` 로 id 를 찾고, 둘 이상이 맞거나 하나도 없으면 묻는다.

## 4. CLI 호출 형식

```powershell
orca plugin dev request local.remote-ps <기능> [--data '<json>'] [--timeout-ms <ms>] --json
```

- 결과는 `{ ok, result: { pluginKey, name, result } }` — 기능의 반환값은 `.result.result` 다. 실패면 `ok:false` 와 `error.message`.
- 한 호출은 기본 30초, 최대 `--timeout-ms 120000` 까지 기다린다. 오래 걸리는 일(세트 실행·올리기)은 시작만 하고 바로 돌아오므로 상태를 따로 읽는다.
- PowerShell 에서 `--data` 는 해시테이블을 JSON 으로 바꿔 넘기면 따옴표·역슬래시 실수가 없다.
- **호출 전에 `[Console]::OutputEncoding = [Text.Encoding]::UTF8` 로 출력 인코딩을 고정한다.** Orca CLI 는 JSON 을 UTF-8 로 내는데, 콘솔 코드 페이지가 949 인 PowerShell(예: Git Bash 에서 띄운 pwsh)은 이를 949 로 읽어 한글 PC 이름 등이 깨지고 `ConvertFrom-Json` 이 실패한다. 플러그인은 문자열을 바꾸지 않는다(`\uXXXX` 로 내보내지 않는다).

```powershell
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$K = 'local.remote-ps'
function Invoke-RemotePs($name, $data) {
  $a = @('plugin', 'dev', 'request', $K, $name, '--json', '--timeout-ms', '120000')
  if ($null -ne $data) { $a += @('--data', ($data | ConvertTo-Json -Compress -Depth 10)) }
  $r = orca @a 2>&1 | Out-String | ConvertFrom-Json
  if (-not $r.ok) { throw "$name 실패: $($r.error.message)" }
  $r.result.result
}
Invoke-RemotePs 'pcs.list' $null
```

**실패를 세 가지로 가른다.**

| 모양 | 뜻 | 할 일 |
|---|---|---|
| `ok:true` 이고 `.result.result.ok:false` | 플러그인이 판정한 실패(세트 형식·연결·이미 실행 중 등) | `errors`·`kind` 를 사용자에게 보고한다 — 다시 시도로 풀리지 않는다 |
| `ok:false` · `error.code:"plugin_request_failed"` | 워커 핸들러가 던진 오류. 이유는 `error.data.requestCode`(`unknown_method`·`timeout`·`unavailable`·핸들러 코드)와 `error.message` | `unavailable` 이면 아래 Orca 재시작 확인으로, 그 밖은 메시지를 보고한다 |
| 그 밖의 `ok:false`, 또는 JSON 이 아닌 출력·연결 실패 | Orca 앱이나 플러그인 워커가 떠 있지 않다(Orca 업데이트·재시작 중 등) — 플러그인이 응답한 것이 아니다 | 아래 Orca 재시작 확인 |

**Orca 재시작 확인과 재시도.** `orca status --json` 의 `.result.app.running` 이 `true`, `.result.runtime.state` 가 `"ready"`, `orca plugin list` 에 `local.remote-ps … running` 이 보일 때까지 5초 간격으로 최대 2분 기다린 뒤 같은 호출을 한 번만 다시 한다. 2분이 지나도 안 되면 그 상태를 보고하고 멈춘다(dev 플러그인이 목록에 없으면 2절대로 다시 로드). Orca 가 재시작되면 진행 중이던 실행은 워커와 함께 사라진다 — 실행 상태는 워커 메모리에만 있고 `run.json` 은 실행이 끝날 때 쓰므로, 재시작 뒤 `run.status` 는 `null` 이고 `history.list` 에도 남지 않는다. 그 실행은 다시 시작해야 하며, 원격에서 이미 돈 명령의 출력은 원격 `<remoteDir>\.runs\<runId>\` 에 남아 있을 수 있다.

## 5. 기능 목록 (워커)

PC 는 `pcId` 로 가리킨다 — `pcs.list` 의 `id` 다. 대상은 원격PC 뿐이다(개발PC 는 대상이 아니다).

| 기능 | `--data` | 반환 | 비고 |
|---|---|---|---|
| `ping` | 없음 | `{version, root, llmDoc}` | 준비 확인 · 플러그인 폴더·이 문서의 절대 경로 |
| `pcs.list` | 없음 | `[{id,name,host,user,workDir,transport,keyPath,connected,running,devSetup,smartAppControl?}]` | `connected` 는 지금 연결이 열려 있는가 · `devSetup` 이 비지 않으면 개발PC 설정이 빠졌다 · `smartAppControl` 은 연결을 열 때(또는 `pcs.smartAppControl` 뒤) 읽은 원격PC 스마트 앱 컨트롤 상태 — Defender 실제 상태(`Get-MpComputerStatus`)를 우선하고 없으면 레지스트리 값(`on` 켬 · `eval` 평가 · `off` 끔 · `unsupported` 미지원 · `unknown` 읽기 실패) — 연결이 없으면 빠진다 |
| `dev.winrmState` | 없음 | `{winrm}` | 개발PC WinRM 서비스 상태(`running`·`stopped`·`starting`·`stopping`·`unknown`) — WinRM 원격PC 접속에 필요 |
| `pcs.test` | `{id}` | `{ok:true}` 또는 `{ok:false,kind,message}` | 연결을 새로 연다. `kind` 는 9절 · 그 PC 가 실행 중(`running`)이면 연결을 건드리지 않고 `{ok:false,kind:'error',message}` 로 거부한다 |
| `pcs.forgetHostKey` | `{id}` | `{ok:true,removed}` | SSH PC 의 호스트 키 기록을 개발PC `%USERPROFILE%\.ssh\known_hosts` 에서 지운다(`ssh-keygen -R <호스트>`). `removed:false` 면 지울 기록이 없었다 · 다음 연결에서 새 키를 자동 등록하므로 이어서 `pcs.test` 를 부른다 · WinRM PC·실행 중이면 거부 · 확인 필요 |
| `pcs.connectAll` | 없음 | `[{id,ok:true}` 또는 `{id,ok:false,kind,message}]` | 저장된 PC 모두의 연결을 동시에 연다. 이미 열린 연결은 그대로 쓴다(끊지 않는다). `kind` 는 9절 |
| `pcs.add` | `{pc:{name,host,user,workDir,transport:'ssh',keyPath}}` | 저장된 PC | SSH 만 CLI 로 — 6절 |
| `pcs.defaultKeyPath` | 없음 | `{path}` | 개발PC 기본 SSH 개인키 경로(`<사용자 폴더>\.ssh\remote-ps_ed25519`) |
| `pcs.devSetup` | `{id}` | `{ok,devSetup}` | 그 PC 에 빠진 개발PC 설정(TrustedHosts·PowerShell 7·SSH 키)을 실행하고 다시 점검한 값을 준다 · 확인 필요(UAC 창) |
| `pcs.winrm` | `{on}` | `{ok,winrm}` | 개발PC WinRM 서비스 켜기(`true`)·끄기 · 확인 필요(UAC 창) |
| `pcs.smartAppControl` | `{id,on}` | `{ok:true,smartAppControl,applied,message?}` 또는 `{ok:false,message}` | 연결된 원격PC 의 스마트 앱 컨트롤을 켜거나(`true` — 값 1) 끈다. 레지스트리를 쓰고 `CiTool --refresh` 뒤 실제 상태를 다시 읽는다 · `applied:false` 면 바로 적용되지 않은 것(재부팅 필요 또는 빌드에 따라 다시 켜지지 않음) — `message` 를 전한다 · 미연결·실행 중이면 거부 · 확인 필요 — 끄면 다시 켜지 못할 수 있다 |
| `pcs.update` · `pcs.remove` | `{id,patch}` · `{id}` | — | 확인 필요 · 그 PC 가 실행 중이면 오류로 거부한다 |
| `sets.list` | 없음 | `{workspaceId,root,files}` | Orca 에서 지금 연 작업 폴더의 `.remoteps` 상대 경로 |
| `sets.open` | `{path,workspaceId?}` | `{ok}` | 그 세트를 Orca 편집기 탭으로 연다(사용자에게 보여줄 때) · `workspaceId` 는 `sets.list` 가 준 값 — 없으면 지금 연 작업 폴더 |
| `sets.remove` | `{path,workspaceId?}` | `{ok}` | 작업 폴더의 그 세트 파일을 지운다 · 플러그인 폴더 안 파일은 거부 · 확인 필요 |
| `run.start` | `{pcId,setText,allowSmartAppControl?,runAs?}` | `{ok:true,runId}` 또는 `{ok:false,errors}` · 스마트 앱 컨트롤이 켜진 PC 면 `{ok:false,smartAppControl:'on',errors}` | `setText` 는 세트 파일 **내용**(문자열). 바로 돌아온다 · 켜진 PC 는 `allowSmartAppControl:true` 일 때만 시작한다 · `runAs`(`remote`·`user`·`system`)를 주면 그 실행의 모든 `ps` 명령 실행 계정을 그 값으로 덮어쓴다(`copy`·`snapshot`·`collect`·`reboot` 는 그대로) — 다른 값은 `ok:false` |
| `run.status` | `{pcId}` | 실행 상태 또는 `null` | 8절 |
| `run.stop` | `{pcId}` | `{ok}` | 지금 명령을 끊고 멈춘다 |
| `run.retryFrom` | `{pcId,id}` | `{ok}` | 멈춘 실행을 명령 `id` 부터 다시 |
| `run.skip` | `{pcId,id}` | `{ok}` | 실패한 명령 `id` 를 건너뛰고 계속 |
| `history.list` | 없음 | 지난 실행 요약 배열(최신 먼저) | `dir` 가 결과 폴더 |
| `history.get` | `{pcId,runId}` | 그 실행의 `run.json` 내용 | |
| `files.list` | `{pcId,path}` | `[{dir,name,size,modified}]` | `modified` 는 ms |
| `files.mkdir` | `{pcId,path}` | `{ok}` | |
| `files.remove` | `{pcId,path}` | `{ok}` | 확인 필요 |
| `files.upload` | `{pcId,local,remote}` | `{ok,started}` | 개발PC 파일·폴더 → 원격 경로. 바로 돌아온다. 같은 PC 에 하나씩 |
| `files.uploadCancel` | `{pcId}` | `{ok,running}` | 보내던 파일은 지우고 이미 올린 파일은 남긴다 |
| `files.download` | `{pcId,remote,local}` | `{ok}` | 원격 파일 → 개발PC |
| `logs.read` | `{pcId,path}` | `{lines}` | 원격 텍스트 파일의 **새 줄만**(같은 경로를 다시 부르면 그 뒤로 붙은 줄) |
| `logs.fetch` | `{pcId,path}` | `{local}` | 원격 로그를 결과 폴더로 내려받는다 |
| `logs.events` | `{pcId,logName,sinceMs,max}` | `[{time,level,id,provider,message}]` | `logName` 은 `Application`·`System` |
| `console.open` | `{pcId}` | `{prompt}` | `console.eval` 전에 한 번 |
| `console.eval` | `{pcId,code}` | `{output,outputChars,error,prompt,stopped,lines}` | 원격 세션(관리자). 변수·현재 폴더가 다음 호출까지 남는다. `output` 에는 `Write-Host`·경고·자세한 출력도 실행 순서대로 든다. `output` 은 뒤쪽 15만 자까지이고, 넘으면 `… 앞부분 생략(뒤 15만 자만 남김)` 줄로 시작한다(Orca 가 1 MiB 넘는 응답을 거절해 그 안에 들게 정한 값). `outputChars` 는 자르기 전 전체 글자 수다. 실행 중 나온 출력은 바로 콘솔 기록에 쌓인다(`console.tail`). `lines` 는 결과 줄 전체 `[{text,cls}]` |
| `console.evalUser` | `{pcId,code}` | `{output,outputChars,error,exitCode,stopped,lines}` | 로그온 사용자 세션에서 한 번 실행(최대 120초). 실행 중 나온 stdout 줄은 바로 콘솔 기록에 쌓인다(`console.tail`). `output`·`outputChars` 는 `console.eval` 과 같다(뒤쪽 15만 자 · 자르기 전 글자 수 — 단 실행 중 읽기가 15만 자 넘게 밀려 건너뛴 구간은 생략 표시 줄 길이로 센다) |
| `console.evalSystem` | `{pcId,code}` | `{output,error,exitCode,stopped,lines}` | SYSTEM 계정에서 한 번 실행(최대 120초) — Intune 처럼 SYSTEM 으로 도는 환경 확인용. 실행 중 기록은 `console.evalUser` 와 같다 |
| `console.tail` | `{pcId,after}` | `{lines,seq,running,prompt}` | `after`(앞서 받은 `seq`) 뒤에 기록에 더해진 줄 중 남은 것. `seq` 는 기록에 더한 줄 수 누계라 지우기·새 세션·2000줄·30만 자 잘림 뒤에도 줄지 않는다. `running` 은 그 PC 의 `console.eval*` 이 도는 중인지 — 편집기는 실행 중 0.3초마다 이것으로 새 줄을 그린다 |
| `console.state` | `{pcId}` | `{open,prompt,lines,history,seq,running}` | 그 PC 의 콘솔 기록(입력·결과·오류 줄 최대 2000줄·글자 합 30만 자, 줄 하나는 뒤쪽 15만 자까지 — 넘으면 앞에서 버린다 · 워커 메모리)과 이전 명령(`history`, 최근 100개)과 세션이 열렸는지. 세션을 새로 열지 않는다. 편집기·CLI 의 `console.eval*` 이 같은 줄 기록에 쌓이고, 이전 명령에는 편집기 입력칸이 `typed:true` 로 보낸 것만 쌓인다. 이전 명령은 플러그인 저장소 키 `consoleHistory:<pcId>` 에 있어 Orca 재시작·`console.close` 뒤에도 남고, `pcs.remove` 가 지운다 |
| `console.clear` | `{pcId}` | `{ok}` | 기록의 줄만 비운다(이전 명령은 남는다) |
| `console.interrupt` · `console.close` | `{pcId}` | — | Ctrl+C · 세션 닫기(`close` 는 줄 기록도 비우고(`seq` 는 남는다), 이전 명령은 남긴다) |
| `terminal.open` | `{pcId}` | `{terminalId}` | 그 PC 원격 세션을 Orca 터미널로 연다(사용자가 직접 칠 때) |
| `folders.openDoc` | `{pcId,path}` | `{ok,path}` | 원격 문서 파일(txt·log·xml·json·ini·config·csv·md·yaml·ps1·bat·cmd·reg·html 등, 10MB 이하)을 지금 연 작업 폴더의 `.orca/remote-ps-view/<pcId>/<드라이브>/<경로>` 에 UTF-8 사본으로 받아 Orca 탭으로 연다(사용자에게 보여줄 때) · `path` 는 드라이브부터 적은 절대 경로 · 폴더·문서 아님·초과·로컬 작업 폴더 없음은 오류 |
| `help.open` | 없음 | `{ok,path}` | 사람용 도움말을 지금 연 작업 폴더의 `.orca\remote-ps-help\help.md` 로 복사해 Orca 탭으로 연다 |
| `setup.openFolder` · `results.openFolder` | 없음 | `{ok,path}` | 플러그인 `setup\` · 결과 폴더(없으면 만든다)를 탐색기로 연다 — 사용자에게 보여 줄 때 |
| `local.pick` | `{mode:'file'\|'folder',initial?}` | `{path}` | 개발PC 파일·폴더 선택 창 — 사람이 고르는 창이라 LLM 은 부르지 않고 경로를 사용자에게 묻는다 |

## 6. 작업 순서 (레시피)

### 세트를 실행하고 결과를 보고한다

1. 대상 PC 를 정한다 — `pcs.list` 에서 id. 원격PC 면 3절대로 확인받는다.
2. 연결을 확인한다 — `pcs.test {id}`. 실패면 9절 표로 원인과 조치를 사용자에게 말하고 멈춘다.
3. 세트 파일을 읽는다 — 경로를 모르면 `sets.list` 의 `root` + `files[i]`. 파일 내용을 그대로 `setText` 로 넘긴다.
4. `run.start {pcId, setText}` — `ok:false` 면 `errors`(세트 형식 오류·이미 실행 중)를 보고한다. `smartAppControl:'on'` 이 붙은 거부면 그 `errors` 문장(스마트 앱 컨트롤이 켜져 서명 없는 파일이 막힐 수 있다)을 사용자에게 전하고, 그래도 실행하라는 답을 받은 뒤에만 `allowSmartAppControl:true` 를 더해 다시 부른다.
5. 상태를 읽는다 — `run.status {pcId}` 를 2~5초 간격으로, `state` 가 `running` 이 아닐 때까지. 오래 걸리는 명령은 그 명령의 `timeoutSec`(0 이면 무제한)만큼 걸릴 수 있다.
6. 결과를 보고한다 — 명령마다 `status`·`exitCode`·`reason`·소요(`endedAt-startedAt`). 실패한 명령은 출력(8절)을 함께 보인다.

```powershell
$set = Get-Content '<세트 파일>' -Raw
$s = Invoke-RemotePs 'run.start' @{ pcId = '<pcId>'; setText = $set }
do { Start-Sleep 3; $st = Invoke-RemotePs 'run.status' @{ pcId = '<pcId>' } } while ($st.state -eq 'running')
$st.steps | Select-Object id, name, status, exitCode, reason
```

### 실패한 명령을 다시 돌리거나 건너뛴다

`state` 가 `stopped` 이고 실패한 명령이 있으면 사용자에게 고르게 한다 — `run.retryFrom {pcId,id}`(그 명령부터 다시) 또는 `run.skip {pcId,id}`(건너뛰고 다음부터). 그 뒤 다시 5번처럼 상태를 읽는다.

### 명령 하나의 출력을 본다

- 끝난 명령: `history.get {pcId, runId}` 의 `steps[i].stdoutFile`·`stderrFile` 이 결과 폴더(`dir`) 안 파일 이름이다 — 개발PC 파일이라 바로 읽는다. 실행 중 `run.status` 의 `steps[i].stdout`·`stderr` 는 끝난 명령의 꼬리만 담는다.
- 실행 중인 PowerShell 명령: 원격 `<remoteDir>\.runs\<runId>\<명령 순번(0부터)>\out.txt`·`err.txt` 를 `logs.read` 로 읽는다.

### 원격 파일을 다룬다

- 목록: `files.list {pcId, path}`.
- 올리기: `files.upload {pcId, local:'<개발PC 경로>', remote:'<원격 폴더>\<이름>'}` → 바로 `{started:true}`. 끝났는지는 `files.list` 로 원격 파일 수·크기를 본다. 같은 PC 에 이미 올리는 중이면 오류다. 멈추려면 `files.uploadCancel`.
- 내려받기: `files.download {pcId, remote, local}`.

### 원격 로그·이벤트를 본다

- 텍스트 로그: `logs.read {pcId, path}` 를 처음 부르면 끝까지, 다시 부르면 새 줄만 온다. 통째 사본은 `logs.fetch`.
- 이벤트 로그: `logs.events {pcId, logName:'System', sinceMs:<ms 시각>, max:200}`.

### 원격에서 명령 한 줄을 돌려 본다

`console.open {pcId}` → `console.eval {pcId, code}` → 끝나면 `console.close`. 한 호출이 120초를 넘기면 CLI 가 끊기므로 오래 걸리는 일은 세트로 돌린다. 토스트처럼 로그온 사용자 화면이 필요한 것은 `console.evalUser`, SYSTEM 계정 맥락(`HKCU` 가 SYSTEM 의 것, `HKU\.DEFAULT` 등)이 필요한 것은 `console.evalSystem`.

### SYSTEM 계정으로 세트를 돌린다

Intune 처럼 SYSTEM 으로 도는 배포를 재려면 세트 명령에 `"runAs": "system"` 을 두거나, 세트를 고치지 않고 `run.start {pcId, setText, runAs:'system'}` 으로 모든 `ps` 명령을 SYSTEM 으로 돌린다. 실제로 돈 계정은 명령마다 `run.status` 의 `steps[i].account`(예 `NT AUTHORITY\SYSTEM`)로 확인해 보고한다. SYSTEM 실행은 원격PC 에 예약 작업을 잠깐 만들었다 지우므로 원격 계정이 관리자여야 한다.

### 재부팅이 필요한 설치를 재고 이어 읽는다

플러그인이 재부팅을 걸고, 다시 붙고, 다음 명령으로 이어 간다 — 재부팅 뒤 따로 다시 연결하거나 다른 기능을 부를 필요가 없다.

1. 세트에 설치 명령을 두고 `successExitCodes` 에 `3010`(필요하면 `1641`)을 넣는다. 그 코드로 끝나면 통과로 보고 재부팅한다. 설치 명령 다음에 재부팅 뒤 확인할 명령(설치 상태·버전·레지스트리)을 둔다. 세트 `resumeAfterReboot` 는 `true`(기본)로 둔다. 재부팅을 원하는 지점이 따로 있으면 `kind:'reboot'` 명령을 둔다.
2. 재부팅은 3절의 범위 승인과 별도로 실행 직전에 확인받는다.
3. `run.start` 뒤 `run.status` 를 계속 읽는다. 재부팅 중에는 그 명령의 `status` 가 `rebooting` 이고 실행 `state` 는 `running` 이다. 다시 붙으면 그 명령이 `passed`·`rebooted:true` 가 되고 다음 명령이 돈다. 다시 붙기를 기다리는 한도는 15분이다 — 넘으면 그 명령이 `failed`·`reason:'lost'` 다.
4. 끝나면 확인 명령의 출력으로 설치 결과를 보고한다(`history.get` 으로도 읽는다).
5. 재부팅을 기다리는 동안 Orca 가 재시작되면 실행이 사라진다(4절 「Orca 재시작 확인과 재시도」). 그때는 `pcs.test` 로 다시 붙은 뒤 확인 명령만 따로 돌린다.

### SSH PC 를 추가한다

`pcs.add {pc:{name, host, user, workDir:'C:\RemotePs', transport:'ssh', keyPath:'<개인키 경로>'}}` → `pcs.test {id}`. `devSetup` 에 항목이 있으면(PowerShell 7·SSH 키 없음) 사용자에게 패널 PC 카드의 「설정」 을 누르라고 안내한다(관리자 확인 창). 원격PC 쪽 준비는 `docs/help.md` 「원격PC — SSH 연결」 절이다. WinRM PC 는 비밀번호가 필요해 사용자가 패널에서 추가한다.

## 7. 세트 파일 형식 (`.remoteps`, JSON)

```json
{
  "version": 1,
  "name": "세트 이름",
  "description": "",
  "onError": "stop",
  "resumeAfterReboot": true,
  "remoteDir": "C:\\RemotePs",
  "commands": [
    { "id": "c1", "name": "PowerShell 판 확인", "kind": "ps", "script": "$PSVersionTable.PSVersion.ToString()", "expectOutput": "5.1", "timeoutSec": 60 },
    { "id": "c2", "name": "산출물 복사", "kind": "copy", "source": "D:\\build\\bin\\Release", "dest": "C:\\RemotePs" },
    { "id": "c3", "name": "장치 스냅샷", "kind": "snapshot", "exePath": "C:\\RemotePs\\app.exe" },
    { "id": "c4", "name": "로그 회수", "kind": "collect", "source": "C:\\RemotePs\\log" },
    { "id": "c5", "name": "재부팅", "kind": "reboot" }
  ]
}
```

| 필드 | 뜻 | 기본값 |
|---|---|---|
| `onError`(세트) | `stop`(실패하면 멈춤) · `continue`(건너뛰고 계속) | `stop` |
| `resumeAfterReboot` | 재부팅 뒤 다음 명령으로 이어 갈지 | `true` |
| `remoteDir` | 원격 작업 폴더. 명령 출력은 `.runs\<runId>\<n>\` | 없으면 실행 대상 원격PC 의 원격 작업 폴더(`pcs.list` 의 `workDir`) |
| `folders` | 편집기 「원격 폴더」 탭에 등록한 폴더 경로 `["C:\\Logs"]` — 드라이브부터 적은 절대 경로(`.`·`..` 구간 불가) · 원격PC 를 가리지 않고 편집기 상단 PC 에서 본다 · 이전 형식(`{pcId,path}` 객체 배열)은 `path` 만 읽고 같은 경로는 합친다. 실행에 쓰이지 않고, 실행 소유 판정(`setKey`)에서도 뺀다 | 없음 |
| `id` · `name` · `kind` | 필수. `id` 는 세트 안에서 유일. `kind` 는 `ps`·`copy`·`snapshot`·`collect`·`reboot` | — |
| `script` | `ps` 의 명령(필수) | — |
| `source` · `dest` | `copy`(개발PC → 원격, 해시 검증) · `collect`(원격 폴더 → 결과 폴더 zip) | `dest` 없으면 실행 폴더(`remoteDir`, 없으면 원격PC 의 원격 작업 폴더) |
| `exePath` | `snapshot` 에서 파일 버전을 볼 exe(선택) | — |
| `runAs` | `remote`(원격 세션·관리자) · `user`(로그온 사용자 세션) · `system`(SYSTEM 계정 예약 작업) — `ps` 명령에만 | `remote` |
| `successExitCodes` | 통과로 볼 종료코드. 3010·1641 이 있으면 그 코드에서 재부팅 | `[0]` |
| `timeoutSec` | 넘으면 끊고 실패. `0` 이면 무제한. 0 이상의 정수 | `0` |
| `onError`(명령) | `inherit` · `stop` · `continue` | `inherit` |
| `expectOutput` | 출력에 이 문자열이 있어야 통과 | 없음 |
| `enabled` | `false` 면 건너뛴다 | `true` |

- 세트를 새로 만들거나 고치면 저장 전에 JSON 이 맞는지 본다. 틀리면 `run.start` 가 `errors` 로 어느 명령·필드인지 돌려준다.

## 8. 실행 상태·결과 읽기

`run.status` 반환:

| 필드 | 뜻 |
|---|---|
| `runId` · `pcId` · `setName` | 실행 식별 |
| `state` | `idle`(시작 전) · `running` · `completed`(모두 통과·건너뜀) · `stopped`(실패로 멈춤) · `cancelled`(중지) |
| `current` | 실행 중인 명령 순번(0부터). 끝나면 없다 |
| `startedAt` · `endedAt` | ms 시각 |
| `steps[i]` | `id` · `name` · `status`(`pending`·`running`·`passed`·`failed`·`skipped`·`cancelled`·`rebooting`·`disabled`) · `exitCode` · `reason`(실패 사유: `exit` 종료코드 · `output` 출력 검증 · `timeout` · `lost` 연결 끊김 · `error`) · `stdout` · `stderr` · `rebooted` · `account`(`ps` 명령을 실제로 돌린 계정 — 예 `NT AUTHORITY\SYSTEM`, 없으면 빠진다) |

결과 폴더: 개발PC `%LOCALAPPDATA%\RemotePs\results\<pcId>\<runId>\`(플러그인 설정 `resultsDir` 로 바뀔 수 있다 — `history.list` 의 `dir` 가 정확하다. 사용자에게 폴더를 보여 줄 때는 `results.openFolder`). 안에 `run.json`(전체 상태)과 `<n>-<id>.out.txt`·`.err.txt`, 회수한 zip 이 있다.

## 9. 연결 확인 오류 (`pcs.test` 의 `kind`)

| kind | 뜻 | 사용자에게 안내할 조치 |
|---|---|---|
| `unreachable` | 원격PC에 닿지 않는다 | 호스트·네트워크·전원 확인 |
| `winrm-off` | WinRM(5985) 응답 없음 | 원격PC에서 `Enable-RemotePsWinRM.ps1` 실행·방화벽 확인 |
| `trustedhosts` | 개발PC가 그 호스트를 신뢰하지 않음 | 패널 PC 카드 「설정」(관리자 확인 창) |
| `auth` | 계정·비밀번호·개인키 거부 | 계정 확인, SSH 면 공개키 등록(`Enable-RemotePsSsh.ps1`) |
| `ssh-off` | SSH(22) 응답 없음 | 원격PC에서 `Enable-RemotePsSsh.ps1` 실행·방화벽 확인 |
| `hostkey` | 호스트 키가 기록과 다름 | 원격PC를 다시 설치했으면 패널 「옛 호스트 키 지우기」 또는 `pcs.forgetHostKey {id}` 뒤 `pcs.test` — 사용자 확인 뒤 |
| `ssh-subsystem` | sshd 에 PowerShell 서브시스템 없음 | 원격PC에서 `Enable-RemotePsSsh.ps1` |
| `pwsh-missing` | 개발PC에 PowerShell 7 없음 | 패널 「설정」 또는 `winget install --id Microsoft.PowerShell --source winget --installer-type wix` |
| `key-missing` | 개인키 파일 없음 | 패널 「설정」(키 생성) |

원격PC 쪽 스크립트 실행은 그 PC 앞의 사람이 해야 한다 — LLM 은 안내만 한다.

## 10. 화면 조작 (CLI 로 안 되는 것만)

CLI 로 안 되는 것: 개발PC 파일·폴더 선택 창(편집기 「파일」·「폴더」), 관리자 확인(UAC) 창(「설정」·「WinRM 서비스」), 사용자에게 화면으로 보여 주기. UAC 창과 Windows 선택 창은 조작하지 않고 사용자에게 넘긴다.

- 도구: `orca computer` (먼저 `orca skills get orca-computer-use` 를 읽는다). `--app orca` 는 제목에 「orca」 가 든 다른 앱 창(브라우저 탭 등)을 잡을 수 있으니 Orca 프로세스를 `pid:<N>` 으로 넘긴다. 조작은 `--restore-window` 로 하며 사용자 화면의 포커스를 가져간다(Windows 는 배경 입력을 지원하지 않는다).
- 요소는 접근성 트리의 이름·역할로 집는다(번호는 매번 `get-app-state` 로 새로 얻는다). 역할 이름은 한글이다(`단추`·`편집`·`콤보 상자`).
- 패널(오른쪽 사이드바 「원격 명령」): `＋ PC`, `새로고침`, `도움말`(Orca 자체에도 같은 이름이 있다 — 「원격PC」 글자 뒤의 것), `setup 폴더`, `결과 폴더`, `개발PC WinRM 서비스` 전환, `전체 연결`, PC 마다 `<이름> 연결 확인`·`<이름> 수정`·`<이름> 삭제`·(빠진 개발PC 설정이 있으면) `설정`, 명령 세트 줄마다 `<경로>`·`<경로> 삭제`(→ `삭제 확인`), 상태 글자 `대기`·`연결됨`·`실행 중`, 연결된 PC 의 `스마트 앱 컨트롤: 켬|평가|끔` 전환(이름이 상태 문구라 PC 끼리 겹칠 수 있다 — 그 PC 이름 뒤 첫 전환으로 집는다 · 끌 때 → `끄기 확인`·`취소`) 또는 `스마트 앱 컨트롤: 미지원|확인 실패` 배지.
- 편집기(`.remoteps` 탭): 맨 위 대상 PC 콤보, `연결 확인`; 왼쪽 탭 `명령`·`파일`·`이력`; 명령 탭 `＋ 명령`·`▶ 실행 (N)`·`■ 중지`, 실패 카드 `이 명령부터 다시`·`건너뛰고 계속`·`로그 위치로`; 파일 탭 `원격 경로` 칸(이름 없음 — 라벨 뒤)·`목록`·`상위`·`올릴 파일·폴더, 또는 내려받을 폴더` 칸·`올리기`·`취소`·`새 폴더`; 오른쪽 PowerShell 콘솔 `명령 입력 후 Enter (↑↓ 이전 명령)` 칸·`실행`; 로그 `logSource`·`실행 출력에서 볼 명령`·`logLevel` 콤보.
- `<select>` 콤보는 값 쓰기가 먹지 않는다 — 클릭 → 0.4초 기다림 → 방향키 → Return.
- 편집기에서 바꾼 세트는 저장(Ctrl+S) 전까지 파일에 없다.
- 편집기 대상 PC 콤보는 사용자가 마지막에 고른 PC 로 열린다 — 화면으로 실행하기 전에 그 값을 확인한다.
- 앱을 시험·검증하는 절차(띄우기·증거·정리)는 레포 검증 스킬 `.claude/skills/verify-remote-ps/` 다. 조작 대상 이름의 최신 목록은 그 `features/` 가 정본이다.
