# Remote PowerShell Commands (Orca 플러그인)

빌드 산출물을 원격PC(실기기)에 복사하고, 등록한 PowerShell 명령을 순서대로 실행·감시·판정하는 비공개 Orca 플러그인이다. 원격 연결은 PC마다 WinRM(PSRemoting)과 SSH(PowerShell 7 SSH 원격) 중에서 고르고, Windows 전용이다. 대상은 원격PC 뿐이다.

## 기능

- **명령 세트 편집기** — `*.remoteps` 파일을 열면 편집기 탭에 2단 화면이 열린다.
  - 왼쪽: 명령 등록·설명·수정·삭제, 체크로 포함/제외, 마우스로 끌어서 순서 변경, 순차 실행·중지(대상 PC 의 스마트 앱 컨트롤이 켜져 있으면 경고 카드를 띄우고 「그래도 실행」 을 눌러야 시작), 오류 시 멈춤/건너뛰고 계속(세트·명령별), 재부팅 후 이어서, 명령별·전체 시작/종료/소요 시간, 실패 카드(이 명령부터 다시 / 건너뛰고 계속 / 로그 위치로), 원격 파일 탭(목록·새 폴더·삭제·올리기·내려받기·로그로 보기, 개발PC 경로는 「파일」·「폴더」 로 Windows 선택 창에서 고른다. 올리기는 진행 막대·파일 n/N·지금 파일 이름을 보이고 「취소」 로 바로 멈춘다 — 보내던 파일은 원격에서 지우고 이미 올린 파일은 남긴다), 원격 폴더 탭(원격 폴더 경로를 세트 파일마다 등록·삭제하고, 등록한 경로를 상단에서 고른 원격PC 에서 내용·하위 폴더로 본다 — 등록 경로는 모든 원격PC 에 같이 쓰이고, 상단 PC 를 바꾸면 고른 폴더를 등록 경로부터 다시 읽는다. 등록 때 상단 PC 에서 경로를 조회해 없으면 등록하지 않는다. 「상위」 는 등록 폴더에서 멈춘다. 문서 파일(txt·log·xml·json·ini·config·csv·md·yaml·ps1·bat·cmd·reg·html 등, 10MB 이하)을 더블클릭하면 열린 작업 폴더의 `.orca\remote-ps-view\<PC id>\…` 에 UTF-8 사본을 받아 Orca 새 탭으로 연다 — 보기 전용 사본이라 고쳐도 원격에는 반영되지 않는다), 실행 이력 탭
  - 오른쪽 위·아래 창은 머리의 ▾/▸ 로 각각 접고 펼친다(접힌 쪽은 머리만 남고 다른 창이 나머지를 채움, 상태는 다음에 열 때도 유지)
  - 다른 탭에 갔다 와도 왼쪽에서 보던 탭·파일 탭 경로·원격 폴더 위치·로그 원본이 그대로 남는다(모든 `.remoteps` 편집기가 마지막 값 하나를 함께 쓴다 — 이 세트에 없는 원격 폴더·다른 PC 의 파일 경로는 복원하지 않는다)
  - 오른쪽 위: 원격 PowerShell 콘솔(변수·현재 폴더 유지, 실행 중 출력(`Write-Host`·경고 포함)이 끝나기 전에 바로 보임, ↑↓ 이전 명령(입력칸에서 친 것만 PC 별 최근 100개 · 재시작·새 세션 뒤에도 남는다), Ctrl+C, 새 세션 — 다른 탭에 갔다 와도·상단 PC 를 바꿨다 돌아와도 그 PC 의 콘솔 내용과 세션이 남는다 · 콘솔 내용은 PC 별 최근 2000줄·30만 자, 명령 하나의 결과는 뒤쪽 15만 자까지)과 「터미널로 열기」(Orca 터미널에서 `Enter-PSSession`)
  - 오른쪽 아래: 로그 — 실행 출력(그 세트가 실행한 것만 — 같은 PC 를 고른 다른 세트의 실행은 보이지 않는다, 실행 중 명령의 출력 실시간, 「전체 명령」 또는 명령 하나를 골라 그 명령 줄만 보기), 원격 로그 파일 따라가기, 이벤트 로그(Application·System), 레벨 필터·검색·따라가기·회수
- **명령 종류** — PowerShell 명령, 빌드 산출물 복사(SHA-256 해시 검증), 장치 스냅샷(모델·BIOS·UUID·Secure Boot·OS·exe 파일 버전, 첫 스냅샷과 바뀐 항목 표시), 로그 회수(zip), 재부팅(재접속까지 대기)
- **실행 위치** — 원격 세션(관리자), 사용자 세션(로그온 사용자의 대화형 예약 작업 — 토스트 알림 확인용), SYSTEM(SYSTEM 계정 예약 작업 — Intune 처럼 SYSTEM 으로 도는 배포 확인용). 콘솔도 같은 세 가지 중에서 고른다. 명령마다 실제로 돈 계정이 실행 결과(`run.json` 의 `account`)에 남는다
- **판정** — 성공 종료코드 목록(기본 0), 출력에 들어 있어야 할 문자열, 타임아웃(초 · 기본 0 = 무제한). 종료코드 3010·1641 이 성공 목록에 있으면 원격PC를 재부팅하고 다시 접속되면 다음 명령으로 간다
- **사이드바 패널** — 원격PC 추가(연결 방식 WinRM/SSH 선택)·수정·연결 확인·삭제, 「전체 연결」(목록의 원격PC 연결을 한 번에 열고 연결 수와 실패한 PC·사유를 보인다 · 이미 연결된 PC 는 그대로 쓴다), PC 카드는 패널 폭과 상관없이 5줄 고정(이름·상태 / 스마트 앱 컨트롤 / `SSH|WinRM · 호스트` / 사용자 / 작업 폴더 — 넘치는 글자는 「…」 로 자르고, 오른쪽 연결 확인·수정·삭제 아이콘은 줄어들지 않는다), 연결된 PC 카드 2줄의 「스마트 앱 컨트롤: 켬·평가·끔」 토글(연결을 열 때 Defender 가 보고하는 실제 상태 `Get-MpComputerStatus` 를 읽고, 없으면 원격 레지스트리 `VerifiedAndReputablePolicyState` 로 판정한다 · 미지원·확인 실패는 토글 없이 배지 · 끄기는 「끄면 다시 켜지 못할 수 있다」 줄의 「끄기 확인」 을 눌러야 실행한다 · 켜기는 값 1(켬)을 쓴다 · 레지스트리를 쓰고 `CiTool --refresh` 뒤 실제 상태를 다시 읽어 배지에 보이고, 요청한 상태가 바로 되지 않으면 재부팅이 필요하거나 그 Windows 빌드에서는 다시 켜지지 않을 수 있다는 안내를 띄운다 · 실행 중에는 꺼진다), 작업 폴더의 `*.remoteps` 목록과 열기·삭제(Orca 에서 작업 폴더를 바꾸면 목록도 그 폴더 것으로 바뀐다 · 휴지통 단추 → 「삭제 확인」 을 눌러야 파일을 지운다 · 휴지통으로 가지 않는다 · 이 플러그인 폴더 안의 세트(새 세트 템플릿 등)는 삭제 단추가 꺼진다)
- **상태바·알림** — 진행 상태(`<PC> · 통과/전체 상태`)와 세트 완료·멈춤 알림
- **setup 폴더** — 사이드바 패널의 「setup 폴더」 버튼이 원격PC로 복사할 준비 스크립트 폴더(`setup\`)를 탐색기로 연다.
- **결과 폴더** — 사이드바 패널의 「결과 폴더」 버튼이 실행 기록이 남는 결과 폴더(설정 `resultsDir`, 기본 `%LOCALAPPDATA%\RemotePs\results`)를 탐색기로 연다. 폴더가 없으면 만든 뒤 연다.
- **개발PC 설정** — PC 카드마다 그 PC에 연결하려면 개발PC에 필요한 설정(WinRM: TrustedHosts 등록 · SSH: PowerShell 7·개인키 파일)을 점검해 빠졌으면 「개발PC 설정 필요: …」 와 「설정」 버튼을 보인다. 「설정」 은 빠진 것만 실행한다 — TrustedHosts 는 관리자 확인(UAC) 창을 거쳐 `Add-DevTrustedHost.ps1`, PowerShell 7 은 관리자 확인을 거쳐 `Install-RemotePsPwsh.ps1`(winget MSI 판, 실패하면 GitHub 릴리스의 MSI), 키는 `New-RemotePsSshKey.ps1`. 패널 「원격PC」 제목 아래에는 개발PC WinRM 서비스 상태와 「개발PC WinRM 서비스」 토글이 있다(켜기/끄기는 관리자 확인 · 시작 유형은 그대로).
- **도움말** — 사이드바 패널 머리와 명령 세트 편집기 상단의 「도움말」 버튼이 연결 설정 문서(`docs/help.md`)를 Orca 탭으로 연다. Orca 는 열린 작업 폴더 안의 파일만 탭으로 열 수 있어, 누를 때마다 그 작업 폴더의 `.orca\remote-ps-help\help.md` 로 복사해 연다. 그 폴더에는 `*` 한 줄짜리 `.gitignore` 를 함께 두어 작업 폴더 레포의 git 에 잡히지 않는다. 작업 폴더가 없거나 원격 작업 폴더면 안내만 보인다.

## 설치 (개발 폴더로 로드)

카탈로그에 올리지 않는다. 이 폴더를 Orca 개발 폴더로 로드한다.

```powershell
orca plugin dev load .            # 승인이 필요하면 지문(approvalFingerprint)을 출력한다
orca plugin dev load . --approve <지문>
```

또는 Orca 설정 → 플러그인 → 「Development folders…」 에 이 폴더를 추가한다. 이 플러그인은 trusted-worker(전체 접근)라 처음 로드할 때 승인한다. 지우려면 `orca plugin dev unload .`.

요구: Orca `1.4.274` 이상, Windows PowerShell 5.1. SSH 연결을 쓰면 개발PC에 PowerShell 7(`pwsh`)과 OpenSSH 클라이언트(Windows 기본 포함)가 필요하다.

## 원격PC 준비

연결 방식별 설정 순서와 오류별 조치는 [`docs/help.md`](docs/help.md)(패널·편집기 「도움말」 버튼으로도 열린다)에 자세히 적었다.

같은 공유기의 워크그룹 실기기를 기준으로 한다. PC마다 아래 두 방식 중 하나를 준비하고, 패널 PC 폼의 「연결 방식」 에서 같은 것을 고른다. 원격PC 스크립트는 관리자 PowerShell 에서 실행하고, 바꾼 것을 `%ProgramData%\RemotePs\` 에 기록한 뒤 `-Undo` 로 되돌린다.

### WinRM

1. **원격PC** — 복사한 폴더에서 `powershell -ExecutionPolicy Bypass -File .\Enable-RemotePsWinRM.ps1` (바로 실행하면 실행 정책·다른 PC에서 받은 파일 표시로 「파일을 로드할 수 없습니다」 가 날 수 있다. `Bypass` 는 그 실행에만 적용)
   - `Enable-PSRemoting`(WinRM 서비스·방화벽 5985), `LocalAccountTokenFilterPolicy=1`(로컬 관리자 계정의 원격 관리자 권한), 실행 정책이 Restricted·AllSigned·Undefined 면 `RemoteSigned`
   - 되돌리기: `setup\Enable-RemotePsWinRM.ps1 -Undo`
2. 사이드바 패널 「＋ PC」 에서 연결 방식 `WinRM` 을 고르고 이름·호스트·사용자·비밀번호·원격 작업 폴더를 넣어 추가한다.
3. **개발PC** — 추가한 PC 카드에 「개발PC 설정 필요: TrustedHosts」 가 보이면 「설정」 을 누른다(관리자 확인 창에서 「예」). 직접 하려면 개발PC 관리자 PowerShell 에서 `setup\Add-DevTrustedHost.ps1 -Hosts <원격PC 이름>`
   - 워크그룹에서는 개발PC가 원격PC를 TrustedHosts 에 올려야 접속된다(WinRM 서비스가 꺼져 있으면 켠다)
   - 되돌리기: `setup\Add-DevTrustedHost.ps1 -Undo`
4. 「연결 확인」 을 누른다. 실패하면 원인(닿지 않음 / WinRM 꺼짐 / TrustedHosts / 계정)을 안내한다.

비밀번호는 Orca 암호화 저장소(`secrets`)에만 두고, PowerShell 브리지에는 표준 입력으로만 넘긴다. 「터미널로 열기」 는 비밀번호를 넘기지 않고 `Get-Credential` 로 다시 묻는다.

### SSH

비밀번호 대신 키 파일로 인증한다. 암호가 걸린 키·비밀번호 인증은 지원하지 않는다.

1. 사이드바 패널 「＋ PC」 에서 연결 방식 `SSH` 를 고르고 이름·호스트·사용자(원격PC 관리자 계정)·개인키 파일(키를 둘 경로 — SSH 를 고르면 개발PC 의 `%USERPROFILE%\.ssh\remote-ps_ed25519` 실제 경로가 기본으로 들어간다. 아직 키가 없어도 되고, 환경변수를 적으면 저장할 때 풀어서 전체 경로로 바꾼다)·원격 작업 폴더를 넣어 추가한다.
2. **개발PC** — 추가한 PC 카드에 「개발PC 설정 필요: …」 가 보이면 「설정」 을 누른다. PowerShell 7 이 없으면 관리자 확인 뒤 `Install-RemotePsPwsh.ps1` 로 설치하고, 키가 없으면 개인키 파일 경로에 암호 없는 ed25519 키와 `.pub` 을 만든다(키는 관리자 불필요). 직접 하려면 `setup\New-RemotePsSshKey.ps1`
   - 스크립트는 `%USERPROFILE%\.ssh\remote-ps_ed25519`(암호 없음)를 만들고 공개키 한 줄을 출력한다. 이미 있으면 덮지 않고 공개키만 다시 출력한다. `-Path` 로 위치를 바꿀 수 있다.
3. **원격PC** — `.pub` 파일을 복사해 스크립트 폴더에서 `powershell -ExecutionPolicy Bypass -File .\Enable-RemotePsSsh.ps1 -PublicKeyFile <.pub 경로>` (또는 `-PublicKey '<공개키 한 줄>'`)
   - OpenSSH 서버 설치·sshd 자동 시작, 방화벽 22, PowerShell 7 이 없으면 옆의 `Install-RemotePsPwsh.ps1` 로 설치(winget `--source winget --installer-type wix` → 실패하면 GitHub 릴리스에서 MSI 가 있는 최신 정식 버전), `sshd_config` 에 PowerShell 서브시스템 줄, `administrators_authorized_keys` 에 공개키(권한은 Administrators·SYSTEM 만)
   - 되돌리기: `setup\Enable-RemotePsSsh.ps1 -Undo` — 이 스크립트가 넣은 줄·규칙만 지우고, 원래 있던 `administrators_authorized_keys` 의 권한을 되돌리며, 이 스크립트가 설치한 OpenSSH 서버·PowerShell 7 은 제거한다
4. 「연결 확인」 을 누른다. 실패하면 원인(닿지 않음 / SSH 꺼짐 / 키 거부 / 호스트 키 바뀜 / 서브시스템 없음 / 개발PC pwsh 없음 / 키 파일 없음)을 안내한다.

처음 연결하는 원격PC의 호스트 키는 개발PC `known_hosts` 에 자동으로 등록하고, 그 뒤 바뀐 키는 거부한다. 원격PC를 다시 설치해 「연결 확인」 이 호스트 키 바뀜으로 실패하면 알림 줄 아래 「옛 호스트 키 지우기」 → 「지우기 확인」 으로 그 호스트의 옛 기록을 지우고(`ssh-keygen -R <호스트>` 와 같다) 바로 다시 연결한다. 「터미널로 열기」 는 `pwsh` 에서 `Enter-PSSession -HostName … -KeyFilePath …` 로 연다. 명령 실행·복사·로그·콘솔·재부팅 대기는 WinRM 과 같게 동작한다.

## 명령 세트 파일(`.remoteps`)

탭 바 ＋ 메뉴의 「새 원격 명령 세트」 로 만든다. 형식은 JSON 이다.

```json
{
  "version": 1,
  "name": "BIOS 업데이트 회귀",
  "description": "",
  "onError": "stop",
  "resumeAfterReboot": true,
  "remoteDir": "C:\\RemotePs",
  "commands": [
    { "id": "c1", "name": "장치 정보 스냅샷", "kind": "snapshot", "exePath": "C:\\RemotePs\\app.exe" },
    { "id": "c2", "name": "빌드 산출물 복사", "kind": "copy", "source": "D:\\...\\bin\\Release", "dest": "C:\\RemotePs" },
    { "id": "c3", "name": "BIOS 업데이트 적용", "kind": "ps", "script": ".\\Test-BiosUpdate.ps1 -Apply", "successExitCodes": [0, 3010], "timeoutSec": 1800 },
    { "id": "c4", "name": "BIOS 버전 검증", "kind": "snapshot", "expectOutput": "[변경] biosVersion" },
    { "id": "c5", "name": "토스트 알림 표시", "kind": "ps", "script": ".\\Test-Toast.ps1", "runAs": "user" },
    { "id": "c6", "name": "로그 회수", "kind": "collect", "source": "C:\\RemotePs\\log" }
  ]
}
```

| 필드 | 뜻 | 기본값 |
|---|---|---|
| `onError` | 세트의 실패 처리 — `stop`(멈춤) · `continue`(건너뛰고 계속) | `stop` |
| `resumeAfterReboot` | 재부팅 뒤 다음 명령으로 이어 갈지 | `true` |
| `remoteDir` | 원격 작업 폴더 — 명령이 여기서 돌고, 출력은 `.runs\<runId>\<n>\` 에 남는다. 새 세트에는 적히지 않고, 편집기 칸을 비우면 키가 지워진다 | 없으면 실행 대상 원격PC 의 원격 작업 폴더(편집기 칸에 흐리게 보인다) |
| `folders` | 「원격 폴더」 탭에 등록한 폴더 경로 `["C:\\Logs", "D:\\Data"]` — 드라이브부터 적은 절대 경로(`.`·`..` 구간 불가)이고 원격PC 를 가리지 않는다. 이전 형식 `[{ "pcId": …, "path": … }]` 도 `path` 만 읽고 같은 경로는 하나로 합친다(다음 저장 때 새 형식). 실행에는 쓰이지 않는다 | 없음(마지막 폴더를 지우면 키가 지워진다) |
| `kind` | `ps` · `copy` · `snapshot` · `collect` · `reboot` | — |
| `runAs` | `remote`(원격 세션·관리자) · `user`(로그온 사용자 세션) · `system`(SYSTEM 계정) | `remote` |
| `successExitCodes` | 통과로 볼 종료코드 | `[0]` |
| `timeoutSec` | 넘으면 프로세스 트리를 끝내고 실패. `0` 이면 무제한(끝날 때까지 기다린다) · 0 이상의 정수만 | `0` |
| `onError`(명령) | `inherit` · `stop` · `continue` | `inherit` |
| `expectOutput` | 출력에 이 문자열이 있어야 통과 | 없음 |
| `enabled` | 실행에 포함할지 | `true` |

## 결과 폴더

실행이 끝나면 `%LOCALAPPDATA%\RemotePs\results\<PC>\<yyyyMMdd-HHmmss>\` 에 `run.json`(명령별 상태·시작/종료·종료코드)과 명령별 출력(`<n>-<id>.out.txt`·`.err.txt`), 회수한 zip 을 남긴다. 로그 창의 「회수」 는 `...\results\<PC>\fetched\` 로 받는다. Orca 설정의 「결과 폴더」(`resultsDir`)로 바꿀 수 있다.

## 알려진 제약

- 패널 안 PowerShell 콘솔은 한 줄씩 실행한다. `Read-Host`·Y/N 확인 같은 대화형 입력, 탭 자동완성은 되지 않는다 — 그런 작업은 「터미널로 열기」 를 쓴다.
- 원격PC가 하나도 없으면 편집기 맨 위에 추가 안내가 뜨고 실행·연결 확인이 막힌다.
- 실행 중인 PC 는 연결 확인·수정·삭제가 막힌다(패널 PC 카드·편집기 「연결 확인」 단추가 꺼진다). 같은 PC 에 실행을 하나만 돌린다.
- 사용자 세션 실행은 원격PC에 로그온한 사용자가 있어야 한다(없으면 `no-user` 실패).
- SYSTEM 실행은 원격 계정이 관리자여야 한다(예약 작업을 만들었다 지운다). SYSTEM 의 `HKCU`·사용자 프로필은 로그온 사용자의 것이 아니다.
- 실행 상태는 워커가 다시 시작되면(플러그인 파일 저장·Orca 재시작) 사라진다. 끝난 실행은 결과 폴더와 「이력」 탭에 남는다.

## 개발

```powershell
orca plugin validate . ; orca plugin test . ; orca plugin check .
```

구조는 3계층이다 — `src/domain`(세트 모델·실행기·판정) ← `src/infra`(PowerShell 브리지 `ps/bridge.ps1`, WinRM·SSH, 파일·로그·저장소) ← `src/worker.ts`·`ui/`(Orca 배선·화면).

### 릴리즈 (버전 태그)

`orca plugin install bitleader-dev/Remote-PowerShell-commands` 는 가장 높은 `vX.Y.Z` 태그를 설치한다(태그가 없으면 기본 브랜치). 그래서 새 판은 `orca-plugin.json` 의 `version` 을 올리고 **같은 번호의 태그**를 달아 올린다.

```powershell
# 1. orca-plugin.json 의 "version" 을 올린다(예 0.1.1 → 0.1.2) — 버전 번호는 이 파일 한 곳에만 있다
# 2. 검사
orca plugin validate . ; orca plugin test . ; orca plugin check .
# 3. 커밋·태그·push
git add orca-plugin.json
git commit -m "설정: 플러그인 버전 0.1.2"
git tag -a v0.1.2 -m "v0.1.2"
git push origin main
git push origin v0.1.2
# 4. 확인 — version·commit 이 방금 태그와 같아야 한다
git ls-remote --tags origin
orca plugin release-entry . --json
```

- 태그 이름은 `v` + `orca-plugin.json` 의 `version` 이다. 둘이 다르면 설치판 판 표시와 태그가 어긋난다.
- 이미 올린 태그는 옮기거나 지우지 않는다 — 고칠 게 있으면 다음 번호로 새로 단다.
- 설치판은 `orca plugin update bitleader-dev.remote-ps` 로 새 태그를 받는다. dev load 한 폴더는 태그와 관계없이 `git pull` 로 바로 바뀐다.
