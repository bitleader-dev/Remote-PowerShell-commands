# Remote PowerShell Commands — 연결 도움말

> 이 문서는 플러그인 폴더 `docs/help.md` 의 사본이다. 「도움말」 버튼을 누를 때마다 작업 폴더의 `.orca\remote-ps-help\help.md` 로 다시 복사되므로, 여기서 고친 내용은 다음에 열 때 사라진다.

테스트는 원격PC에서만 돌린다. 원격PC에는 WinRM 또는 SSH 로 연결한다. 원격PC는 같은 공유기에 연결된 워크그룹 실기기를 기준으로 한다.

## 연결 방식 고르기

| 대상 | 언제 쓰나 | 원격PC에 필요한 것 | 개발PC에 필요한 것 | 인증 |
|---|---|---|---|---|
| 원격PC — WinRM | Windows PowerShell 5.1 만 있는 PC, 설정을 가장 적게 하고 싶을 때 | WinRM(PSRemoting) 켜기 | TrustedHosts 등록 | 로컬 관리자 계정·비밀번호 |
| 원격PC — SSH | 비밀번호를 저장하고 싶지 않을 때, WinRM 을 켤 수 없을 때 | OpenSSH 서버·PowerShell 7 | PowerShell 7(`pwsh`)·SSH 키 | 개인키 파일 |

- 패널 「＋ PC」 폼의 **연결 방식** 에서 WinRM 또는 SSH 를 고른다. 원격PC를 하나도 추가하지 않으면 편집기 맨 위에 추가 안내가 뜨고 실행할 수 없다.
- 원격PC 쪽 스크립트는 모두 **원격PC의 관리자 PowerShell** 에서 실행한다. 관리자가 아니면 아무것도 바꾸지 않고 종료코드 2 로 끝난다.
- 스크립트는 바꾼 것을 `%ProgramData%\RemotePs\` 에 기록하고, `-Undo` 로 그것만 되돌린다.
- 스크립트는 이 플러그인 폴더의 `setup\` 에 있다. 사이드바 패널의 「setup 폴더」 버튼을 누르면 탐색기로 그 폴더가 열린다.
- 원격PC용 스크립트는 원격PC로 복사해서 실행한다(USB·공유 폴더 등). WinRM 은 `Enable-RemotePsWinRM.ps1` 하나, SSH 는 `Enable-RemotePsSsh.ps1`·`RemotePsSsh.Text.ps1`·`Install-RemotePsPwsh.ps1` 셋을 **같은 폴더**에 복사한다(`Enable-RemotePsSsh.ps1` 이 옆의 두 파일을 불러 쓴다). `setup` 폴더를 통째로 복사해도 된다.
- 원격PC에서는 실행 정책이나 「다른 PC에서 받은 파일」 표시 때문에 `.\Enable-RemotePsWinRM.ps1` 처럼 바로 실행하면 「파일을 로드할 수 없습니다」 가 날 수 있다. 복사한 폴더로 `cd` 한 뒤 `powershell -ExecutionPolicy Bypass -File .\Enable-RemotePsWinRM.ps1` 처럼 실행한다 — `Bypass` 는 이 실행에만 적용되고 PC 의 실행 정책은 바꾸지 않는다. 예: `cd C:\Temp` 뒤 `powershell -ExecutionPolicy Bypass -File .\Enable-RemotePsWinRM.ps1`.
- **개발PC 쪽 준비는 PC 를 추가한 뒤 PC 카드의 「설정」 버튼으로 한다.** 카드에 「개발PC 설정 필요: …」 가 보이면 누른다 — TrustedHosts 등록은 관리자 확인(UAC) 창에서 「예」를 눌러야 하고, PowerShell 7 이 없으면 관리자 확인(UAC) 뒤 winget 으로 설치하고 안 되면 GitHub 에서 MSI 를 받아 설치하며, SSH 키가 없으면 그 PC 의 개인키 경로에 만든다. 버튼이 실패할 때만 각 절의 「직접 하려면」 명령을 쓴다.

## 원격PC 사용자 계정 확인

PC 추가 폼의 「사용자」 칸에는 **원격PC의 관리자 계정 이름**을 적는다. 원격PC PowerShell 에서 확인한다.

```powershell
whoami
# 예) desktop-ab12\tester  →  「사용자」 칸에 tester
```

- `\` 앞은 PC 이름, 뒤가 계정 이름이다. 로컬 계정은 뒤쪽만 적는다.
- Microsoft 계정(이메일)으로 로그인하는 PC도 이메일이 아니라 `whoami` 에 나온 로컬 이름(보통 `C:\Users\` 아래 폴더 이름)을 적는다.
- 그 계정이 관리자인지는 아래 목록에 나오는지로 확인한다(`S-1-5-32-544` 는 Administrators 그룹 — 그룹 이름 표기와 관계없다).

```powershell
Get-LocalGroupMember -SID S-1-5-32-544
```

- SSH 는 관리자 계정이면 어느 계정이든 `Enable-RemotePsSsh.ps1` 로 등록한 같은 공개키로 접속한다.

## 원격PC — WinRM 연결

### 1. 원격PC 준비 (원격PC 관리자 PowerShell)

스크립트를 복사한 폴더에서:

```powershell
powershell -ExecutionPolicy Bypass -File .\Enable-RemotePsWinRM.ps1
```

- PSRemoting 을 켠다(WinRM 서비스 자동 시작, 방화벽 TCP 5985 허용).
- 로컬 관리자 계정이 원격에서 관리자 권한을 갖도록 `LocalAccountTokenFilterPolicy=1` 을 설정한다.
- 실행 정책이 `Restricted`·`AllSigned`·`Undefined` 면 `RemoteSigned` 로 바꾼다.

### 2. 패널에서 PC 추가

1. 사이드바 패널 「＋ PC」 를 누른다.
2. 연결 방식 **WinRM** 을 고른다.
3. 이름·호스트(원격PC 이름)·사용자(원격PC 로컬 관리자 계정 — 「원격PC 사용자 계정 확인」 참고)·비밀번호·원격 작업 폴더(기본 `C:\RemotePs`)를 넣고 「추가」 를 누른다.

- 비밀번호는 Orca 암호화 저장소에만 둔다. 수정할 때 비밀번호를 비워 두면 저장된 값을 그대로 쓴다.
- 「터미널로 열기」 는 비밀번호를 넘기지 않고 `Get-Credential` 창으로 다시 묻는다.

### 3. 개발PC 준비 — PC 카드의 「설정」 버튼

1. 추가한 PC 카드에 「개발PC 설정 필요: TrustedHosts」 가 보이면 「설정」 을 누른다.
2. 관리자 확인(UAC) 창에서 「예」를 누른다. 끝나면 카드의 안내가 사라진다.
3. PC 카드의 「연결 확인」(새로고침 아이콘)을 누른다. 「연결됨」 이 나오면 끝이다.

- 워크그룹에서는 개발PC가 원격PC를 TrustedHosts 에 올려야 접속할 수 있다. 「설정」 은 그 PC 의 호스트를 TrustedHosts 에 더하고, 개발PC의 WinRM 서비스가 꺼져 있으면 켠다.
- 개발PC의 WinRM 서비스 상태는 사이드바 패널 「원격PC」 제목 아래 「개발PC WinRM 서비스」 토글 옆에 보인다(실행 중·중지됨 등). 토글로 직접 켜고 끌 수 있다 — 관리자 확인(UAC) 창에서 「예」를 눌러야 하고, 시작 유형(수동)은 바꾸지 않으므로 재부팅하면 원래 상태로 돌아갈 수 있다.

직접 하려면 (개발PC 관리자 PowerShell, 플러그인 폴더에서):

```powershell
.\setup\Add-DevTrustedHost.ps1 -Hosts <원격PC 이름>
```

- 여러 대면 `-Hosts pc1,pc2` 로 쓴다.

## 원격PC — SSH 연결

비밀번호 대신 키 파일로 인증한다. 암호가 걸린 키와 비밀번호 인증은 지원하지 않는다.

### 1. 패널에서 PC 추가

1. 사이드바 패널 「＋ PC」 를 누른다.
2. 연결 방식 **SSH** 를 고른다. 비밀번호 칸이 「개인키 파일」 칸으로 바뀐다.
3. 이름·호스트·사용자(원격PC 관리자 계정 — 「원격PC 사용자 계정 확인」 참고)·개인키 파일·원격 작업 폴더를 넣고 「추가」 를 누른다. 개인키 파일은 키를 둘(또는 이미 둔) 파일 경로다. SSH 를 고르면 개발PC 의 기본 경로(`C:\Users\<나>\.ssh\remote-ps_ed25519`)가 미리 들어가 있으니 다른 키를 쓸 때만 바꾼다. `%USERPROFILE%` 같은 환경변수를 적어도 저장할 때 풀어서 전체 경로로 바꾼다. 아직 키가 없어도 된다.

### 2. 개발PC 준비 — PC 카드의 「설정」 버튼

1. 추가한 PC 카드에 「개발PC 설정 필요: PowerShell 7 · SSH 키」 처럼 빠진 것이 보이면 「설정」 을 누른다.
2. PowerShell 7 이 없으면 관리자 확인(UAC) 창에서 「예」를 누른 뒤 `setup\Install-RemotePsPwsh.ps1` 로 설치한다(아래 3단계와 같은 방식). 키가 없으면 개인키 파일 경로에 암호 없는 ed25519 키와 `.pub` 공개키를 만든다 — 키 생성에는 관리자 확인 창이 뜨지 않는다. 끝나면 카드의 안내가 사라진다.
3. 공개키는 개인키 경로 뒤에 `.pub` 을 붙인 파일이다(예: `C:\Users\<나>\.ssh\remote-ps_ed25519.pub`). 다음 단계에서 원격PC로 복사한다.

직접 하려면 (일반 PowerShell, 플러그인 폴더에서):

```powershell
pwsh -v
winget install --id Microsoft.PowerShell --source winget --installer-type wix
.\setup\New-RemotePsSshKey.ps1
```

- `New-RemotePsSshKey.ps1` 은 `%USERPROFILE%\.ssh\remote-ps_ed25519`(암호 없음)와 `.pub` 공개키를 만든다. 이미 있으면 덮지 않고 공개키만 다시 출력한다. 출력의 마지막 줄(`ssh-ed25519 …`)이 공개키다.
- 다른 위치에 두려면 `-Path <경로>` 를 붙인다. 패널의 「개인키 파일」 과 같은 경로여야 한다.

### 3. 원격PC 준비 (원격PC 관리자 PowerShell)

공개키 파일(`remote-ps_ed25519.pub`)을 원격PC의 스크립트 폴더에 **같이** 복사한 뒤, 그 폴더로 `cd` 해서 실행한다. 개인키(확장자 없는 `remote-ps_ed25519`)는 복사하지 않는다.

```powershell
powershell -ExecutionPolicy Bypass -File .\Enable-RemotePsSsh.ps1 -PublicKeyFile .\remote-ps_ed25519.pub
```

- 다른 곳에 두면 그 전체 경로를 넘긴다. 파일 이름만 넘기면 스크립트 폴더가 아니라 지금 `cd` 한 폴더에서 찾는다. 「공개키 파일을 찾지 못했다」 가 나오면 그 경로에 파일이 있는지 본다.

- PowerShell 7 은 `C:\Program Files\PowerShell\7\pwsh.exe` 에 있어야 한다. 없으면 스크립트가 옆의 `Install-RemotePsPwsh.ps1` 로 설치한다 — 먼저 `winget install --id Microsoft.PowerShell --source winget --installer-type wix`(MSI 판)를 시도하고, 실패하거나 winget 이 없으면 GitHub 릴리스에서 MSI 가 있는 최신 정식 버전(7.7 부터는 MSI 를 배포하지 않아 7.6.x)을 받아 설치한다. 인터넷 연결이 필요하다. Microsoft Store 판은 다른 폴더에 설치돼 쓸 수 없다.
- OpenSSH 서버와 PowerShell 7 설치는 시스템에 따라 **최대 20분 정도** 걸릴 수 있다. 진행 표시 없이 멈춘 것처럼 보여도 끝날 때까지 창을 닫지 않는다.

공개키 문자열을 그대로 넘기려면 `-PublicKey 'ssh-ed25519 AAAA… remote-ps'` 로 쓴다.

- OpenSSH 서버를 설치하고 sshd 를 자동 시작으로 켠다. 방화벽 TCP 22 를 연다.
- PowerShell 7 이 없으면 `Install-RemotePsPwsh.ps1` 로 설치한다(winget, 안 되면 GitHub MSI — 위 설명).
- `sshd_config` 에 PowerShell 서브시스템 줄을 넣는다.
- 공개키를 `C:\ProgramData\ssh\administrators_authorized_keys` 에 등록하고 권한을 Administrators·SYSTEM 으로 제한한다.

### 4. 연결 확인

PC 카드의 「연결 확인」 을 누른다. 「연결됨」 이 나오면 끝이다.

- 처음 연결하는 원격PC의 호스트 키는 개발PC `known_hosts` 에 자동으로 등록된다. 그 뒤 키가 바뀌면 연결을 거부한다.
- 원격PC를 다시 설치해 키가 바뀌었으면 알림 줄 아래 「옛 호스트 키 지우기」 → 「지우기 확인」 을 누른다. 그 호스트의 옛 기록만 지우고 바로 다시 연결해 새 키를 등록한다. 다시 설치하지 않았는데 키가 바뀌었다면 다른 장비가 그 주소로 응답하고 있을 수 있으니 지우기 전에 확인한다.
- 「터미널로 열기」 는 `pwsh` 에서 `Enter-PSSession -HostName … -KeyFilePath …` 로 연다.
- 연결된 뒤에는 명령 실행·복사·로그·콘솔·재부팅 대기가 WinRM 과 똑같이 동작한다.

## 연결한 뒤 — 명령 세트로 테스트하기

연결이 되면 명령 세트 파일(`.remoteps`)을 만들어 편집기 탭으로 열고, 거기서 명령을 등록·실행한다.

### 1. 명령 세트 파일 만들기

- **새로 만들기** — Orca 탭 바의 **＋** 메뉴에서 「새 원격 명령 세트」 를 고른다. 지금 작업 폴더에 `.remoteps` 파일이 생기고 편집기 탭으로 열린다.
- 작업 폴더의 `.remoteps` 는 사이드바 패널 「명령 세트」 목록에 나오고, 누르면 탭으로 열린다. 「작업 폴더에 .remoteps 가 없다」 가 보이면 아직 파일이 없는 것이다. 목록 줄의 휴지통 단추(「<경로> 삭제」)를 누르고 「삭제 확인」 을 누르면 그 파일을 지운다 — 플러그인 폴더 안의 파일은 지울 수 없다.
- 패널 「전체 연결」 은 저장된 PC 모두에 한 번에 연결한다. 실패한 PC 가 있을 때만 「전체 연결: 연결됨 n/N · 실패 — …」 를 보인다.

### 2. 편집기 탭 화면

- **위쪽** — 대상 PC 선택. 연결한 원격PC를 고른다(실행 중에는 바꿀 수 없다).
- **왼쪽** — 명령 목록. 명령 추가·수정·삭제, 체크로 포함/제외, 마우스로 끌어서 순서 변경. 명령 종류는 PowerShell 명령·빌드 산출물 복사·장치 스냅샷·로그 회수·재부팅이다. 「오류 시」 를 멈춤 또는 건너뛰고 계속으로 정한다(세트·명령별).
- **왼쪽 「원격 폴더」 탭** — 자주 보는 원격 폴더 경로를 세트에 등록해 두고, 상단에서 고른 원격PC 에서 본다 — 등록한 경로는 모든 원격PC 에 같이 쓰이고, 세트 파일마다 따로 등록한다. `C:\Logs` 처럼 경로를 적은 뒤 「등록」 을 누른다(상단에서 고른 원격PC 에 폴더가 없거나 연결이 안 되면 등록하지 않는다). 등록 줄을 누르면 아래에 그 폴더의 파일·폴더가 보이고, 상단 PC 를 바꾸면 고른 폴더를 그 PC 에서 등록 경로부터 다시 읽는다. 폴더를 두 번 누르면 들어간다(「상위」 는 등록한 폴더까지). txt·log·xml 같은 문서 파일(10MB 이하)을 두 번 누르면 Orca 새 탭으로 열린다 — 지금 연 작업 폴더의 `.orca\remote-ps-view` 에 받은 보기 전용 사본이라 고쳐도 원격PC 에는 반영되지 않는다.
- **오른쪽 위** — 원격 PowerShell 콘솔. 명령을 바로 쳐 볼 수 있다(변수·현재 폴더 유지, 실행 중 출력(`Write-Host`·경고 포함)은 명령이 끝나기 전에 나오는 대로 보인다, ↑↓ 이전 명령, Ctrl+C). ↑↓ 이전 명령은 입력칸에서 친 명령만 PC 별 최근 100개를 저장해 Orca 를 다시 띄워도, 「새 세션」 을 눌러도 남는다(넘으면 오래된 것부터 지운다 · PC 를 삭제하면 함께 지운다). 다른 탭에 갔다 와도·상단 PC 를 바꿨다 돌아와도 그 PC 의 콘솔 내용과 세션이 남는다(「지우기」 는 내용만, 「새 세션」 은 세션과 내용을 비운다). 콘솔 내용은 PC 별 최근 2000줄·30만 자까지 남고 넘으면 앞에서부터 지운다. 명령 하나의 결과는 뒤쪽 15만 자까지만 남기고 앞은 「… 앞부분 생략」 줄로 줄인다. 왼쪽에서 보던 탭·파일 경로·원격 폴더 위치·로그 원본도 그대로 남는다. 「터미널로 열기」 는 Orca 터미널에서 원격 세션을 연다.
- **오른쪽 아래** — 로그. 실행 출력(실시간), 원격 로그 파일 따라가기, 이벤트 로그(Application·System). 실행 출력은 이 세트가 실행한 것만 보인다 — 같은 PC 를 고른 다른 세트 편집기의 실행은 섞이지 않는다(편집기를 다시 열면 세트 내용이 실행 때와 같을 때만 그 실행을 이어 보인다 — 「원격 폴더」 등록은 세지 않는다). 옆 칸에서 「전체 명령」 또는 「1. 명령 이름」 처럼 명령 하나를 골라 그 명령의 줄만 볼 수 있다(실패 카드의 「로그 위치로」 도 그 명령을 골라 연다).

### 3. 실행

1. 왼쪽 위 **「▶ 실행 (N)」** 을 누른다. N 은 체크된 명령 수다. 위에서부터 차례로 원격PC에서 실행한다. 원격PC의 스마트 앱 컨트롤이 켜져 있으면 실행하지 않고 경고 카드가 뜬다 — 서명 없는 실행 파일·스크립트가 막힐 수 있으니 확인한 뒤 「그래도 실행」 을 누르거나 「취소」 한다.
2. 명령마다 판정한다 — 성공 종료코드(기본 0), 출력에 들어 있어야 할 문자열, 시간 제한(명령 폼의 「타임아웃(초)」 — 기본 0 은 무제한, 음수·문자·소수는 저장되지 않는다). 종료코드 3010·1641 이 성공 목록에 있으면 원격PC를 재부팅하고 다시 접속되면 다음 명령으로 간다.
3. 실패하면 실패 카드에서 「이 명령부터 다시」 또는 「건너뛰고 계속」 을 고른다.
4. 진행 상황은 Orca 아래 상태바에도 보이고, 세트가 끝나거나 멈추면 알림이 뜬다.
5. 실행 기록(`run.json`·명령별 출력·회수한 zip)은 개발PC 결과 폴더(기본 `%LOCALAPPDATA%\RemotePs\results\<PC>\<실행 ID>\`, 플러그인 설정 `resultsDir` 로 바꿀 수 있다)에 남는다. 패널 「결과 폴더」 버튼이 그 폴더를 탐색기로 연다.

- **타임아웃(초)** — 명령이 이 시간 안에 끝나지 않으면 강제로 끝내고 실패로 판정한다. **0 이면 무제한**이라 끝날 때까지 기다린다(기본값 0 · 칸을 비워도 0). 오래 걸리는 설치·업데이트 명령은 0 으로 두고, 멈추면 「■ 중지」 로 끝낸다. 0 이상의 정수만 받는다 — 음수·문자·소수를 넣고 「추가」/「저장」 을 누르면 칸 아래에 오류가 뜨고 저장되지 않는다. 세트 파일에 `timeoutSec` 이 없는 명령도 무제한이다.
- **로그 명령별 보기** — 오른쪽 아래 로그 창의 원본이 「실행 출력」 이면 그 옆에 명령 선택 칸이 보인다. 「전체 명령」 은 모든 명령의 출력을 실행 순서대로 보이고, 「3. 일부러 실패」 처럼 명령 하나를 고르면 그 명령의 줄(줄 앞 `[3]`)만 보인다. 세트 시작·끝 같은 세트 전체 줄은 「전체 명령」 에서만 보인다. 칸의 목록은 마지막 실행의 명령 순서를 따른다(실행 뒤에 명령 순서를 바꿔도 로그 번호와 어긋나지 않는다). 레벨 필터(WARN 이상·ERROR)와 검색칸도 함께 걸린다. 실패 카드의 「로그 위치로」 를 누르면 그 명령이 골라진 채로 열린다.
- 파일 형식과 명령 종류별 설정 항목은 플러그인 폴더 `README.md` 의 「명령 세트 파일(`.remoteps`)」 절에 있다.

### 4. 파일 올리기

편집기 탭 왼쪽의 **파일** 탭에서 개발PC 파일·폴더를 원격PC로 올린다.

1. 「원격 경로」 에 올릴 원격 폴더를 넣는다.
2. 「개발PC 경로」 옆 **「파일」** 또는 **「폴더」** 를 눌러 선택 창에서 고른다(경로를 직접 적어도 된다).
3. **「올리기」** 를 누른다. 폴더는 하위 폴더·빈 폴더까지 같은 구조로 올린다.

- **진행 상태** — 올리는 동안 진행 막대와 %(전체 크기 기준), 「올린 파일 수/전체 파일 수 · 지금 보내는 파일 이름」 이 보인다. 파일 하나가 끝날 때마다 갱신된다. 이 동안 「올리기」 는 눌리지 않는다.
- **취소** — 진행 막대 옆 **「취소」** 를 누르면 바로 멈춘다. 보내던 파일은 다 올라가지 않았으므로 원격에서 지우고, 그 전에 다 올라간 파일은 남긴다. 「취소됨 · n/N 올림」 이 보이면 n 개가 원격에 남은 것이다.
- 끝나면 「올리기 완료 · n/N」 이 보이고 원격 파일 목록이 다시 읽힌다. 오류면 「오류 · 원인」 이 보인다. 「취소했지만 보내던 파일을 지우지 못했다」 가 나오면 함께 적힌 원격 파일을 목록에서 직접 지운다.
- 올리는 중에도 파일 목록·로그 보기는 쓸 수 있다. 같은 PC 에는 한 번에 하나만 올린다.

### 5. LLM(Claude Code 등)에게 조작 맡기기

플러그인 폴더의 `docs\llm.md` 는 사람이 아니라 LLM 이 읽는 조작 문서다. LLM 이 이 문서를 보고 `orca plugin dev request` 명령으로 세트 실행·상태 확인·실패 명령 다시 실행·원격 파일·로그·콘솔을 직접 다루고 결과를 보고한다.

1. Orca 터미널 등에서 LLM 을 연다(어느 폴더에서든 된다).
2. 「`orca plugin dev request local.remote-ps ping --json` 의 `llmDoc` 경로에 있는 문서를 읽고 <원격PC 이름> 에서 `<세트 파일>.remoteps` 실행해서 결과 알려줘」 처럼 요청한다 — `ping` 이 `llm.md` 의 절대 경로(`llmDoc`)와 플러그인 폴더(`root`)를 돌려준다.

- 플러그인이 개발 플러그인으로 로드돼 있어야 한다 — 아래 「개발 플러그인으로 올리기」. 설치판(`orca plugin install` 로 설치한 것 — GitHub 주소든 로컬 폴더든)은 `orca plugin dev request` 를 받지 않는다. 화면(패널·편집기)으로만 쓸 거면 설치판도 된다.
- 원격PC 에서 실행·재부팅·원격 파일 삭제·PC 수정·삭제·세트 수정처럼 되돌리기 어려운 동작은 LLM 이 실행 직전에 무엇을 어디에 하는지 묻고 답을 받은 뒤에 한다.
- 비밀번호는 LLM 에게 넘기지 않는다 — WinRM PC 추가·비밀번호 변경은 패널에서 직접 한다. SSH PC 는 비밀번호가 없어 LLM 이 추가할 수 있다.
- 파일 선택 창·관리자 확인(UAC) 창은 LLM 이 누르지 않고 사람에게 넘긴다.

#### 개발 플러그인으로 올리기

**LLM 에게 맡기기** — 아래 프롬프트를 그대로 복사해 LLM(Orca 터미널의 Claude Code 등)에 붙여 넣는다. LLM 이 상태를 확인하고 필요한 것만 하며, 설치판 제거·권한 승인 전에는 묻는다.

```text
Orca 플러그인 「Remote PowerShell Commands」 를 개발 플러그인(dev load)으로 올려줘. 순서대로 확인하고 필요한 것만 해.

1. `orca plugin list --json` 으로 상태를 본다.
   - `local.remote-ps` 가 isDev true · running 이면 2번(설치판 확인)만 하고 5번으로 간다.
   - `local.remote-ps` 가 disabled 면 `orca plugin enable local.remote-ps --json` 으로 켠다(exit 3 이면 4번처럼 지문 승인).
2. `bitleader-dev.remote-ps`(설치판)가 있으면 「설치판을 지우고 개발판으로 바꾼다 — 설치판에만 등록한 PC 는 다시 추가해야 할 수 있다」 고 말하고 내 답을 받은 뒤 `orca plugin uninstall bitleader-dev.remote-ps --json` 을 한다.
3. 플러그인 소스 폴더를 정한다. 어느 폴더에 둘지 나에게 묻는다(제안: `$env:USERPROFILE\OrcaPlugins\Remote-PowerShell-commands` — 명령에는 풀어 쓴 절대 경로를 넣는다). 그 폴더에 `orca-plugin.json` 이 없으면 `git clone https://github.com/bitleader-dev/Remote-PowerShell-commands.git "<폴더>"` 로 받고, 있으면 `git -C "<폴더>" pull` 한다.
4. `orca plugin dev load "<폴더>" --json` 을 한다. exit 3(approval_required)이면 `error.message` 의 권한 목록과 `error.data.approvalFingerprint` 를 나에게 그대로 보이고, 내가 승인하면 `orca plugin dev load "<폴더>" --approve <지문> --json` 으로 다시 한다. 혼자 승인하지 않는다.
5. 확인: `orca plugin list --json` 에서 `local.remote-ps` 가 isDev true · running 이고, `orca plugin dev request local.remote-ps ping --json` 이 `result.result.version` 을 답해야 한다.
6. `ping` 결과의 `result.result.llmDoc` 경로의 문서(llm.md)를 읽고, `orca plugin dev request local.remote-ps pcs.list --json` 으로 등록된 PC 를 보인 뒤 끝낸다.

Orca 를 띄우거나 끄지 않는다. 실패하면 실행한 명령과 오류 출력을 그대로 보이고 멈춘다.
```

**직접 하기** — PowerShell 에서 한 번만 한다(Orca 가 떠 있어야 한다).

1. 플러그인 소스 폴더를 준비한다. 없으면 받는다.
   ```powershell
   git clone https://github.com/bitleader-dev/Remote-PowerShell-commands.git "<플러그인 폴더>"
   ```
2. 설치판이 있으면 지운다. 설치판(`bitleader-dev.remote-ps`)과 개발판(`local.remote-ps`)은 이름이 달라 둘 다 두면 패널이 두 개가 된다.
   ```powershell
   orca plugin uninstall bitleader-dev.remote-ps
   ```
3. 올린다. 처음에는 승인이 필요하다며 끝나고 지문(`Fingerprint: ap1-…`)을 알려 준다.
   ```powershell
   orca plugin dev load "<플러그인 폴더>"
   ```
4. 안내된 권한(워커 실행·자체 저장소·비밀 저장소·작업 폴더·터미널·알림)을 확인하고, 그 지문으로 다시 올린다.
   ```powershell
   orca plugin dev load "<플러그인 폴더>" --approve <지문>
   ```
5. 확인한다 — `local.remote-ps` 가 `dev`·`running` 이고, `ping` 이 판(`version`)을 답하면 된다.
   ```powershell
   orca plugin list
   orca plugin dev request local.remote-ps ping --json
   ```

- PC 목록·비밀번호는 플러그인 이름마다 따로 저장될 수 있다. 설치판에서 등록한 PC 가 패널에 없으면 다시 추가한다.
- 업데이트는 그 폴더에서 `git pull` 만 하면 Orca 가 바뀐 파일을 바로 다시 읽는다. 플러그인이 요구하는 권한이 늘었을 때만 3~4 단계를 다시 한다.
- `orca plugin list` 에 `local.remote-ps` 가 `disabled` 로 보이면 `orca plugin enable local.remote-ps` 로 켠다.
- 내리려면 `orca plugin dev unload "<플러그인 폴더>"`.
- 이 폴더가 곧 실행본이다 — 지우거나 옮기면 플러그인이 멈춘다.

## 연결 확인 오류별 조치

「연결 확인」 이 실패하면 패널에 원인과 원문 오류가 나온다.

| 오류 | 뜻 | 조치 |
|---|---|---|
| `unreachable` | 원격PC에 닿지 않는다 | 호스트 이름(또는 주소), 같은 공유기 연결 여부, 원격PC 전원을 확인한다 |
| `winrm-off` | WinRM(5985)이 응답하지 않는다 | 원격PC에서 `Enable-RemotePsWinRM.ps1` 을 실행했는지, 방화벽이 5985 를 막지 않는지 확인한다 |
| `trustedhosts` | 개발PC가 이 호스트를 신뢰하지 않는다 | PC 카드의 「설정」 을 누른다. 안 되면 개발PC 관리자 PowerShell 에서 `Add-DevTrustedHost.ps1 -Hosts <호스트>` 를 실행한다 |
| `auth` | 계정·비밀번호(SSH 는 개인키)가 거부됐거나, 원격 관리자 권한이 걸러졌다 | 계정을 확인한다. WinRM 로컬 계정이면 `Enable-RemotePsWinRM.ps1`, SSH 면 공개키를 `Enable-RemotePsSsh.ps1` 로 등록했는지 확인한다 |
| `ssh-off` | SSH(22)가 응답하지 않는다 | 원격PC에서 `Enable-RemotePsSsh.ps1` 을 실행했는지, 방화벽이 22 를 막지 않는지 확인한다 |
| `hostkey` | 원격PC의 호스트 키가 기록과 다르다 | 원격PC를 다시 설치했다면 알림 줄 아래 「옛 호스트 키 지우기」 로 옛 기록을 지운다(개발PC에서 `ssh-keygen -R <호스트>` 와 같다) |
| `ssh-subsystem` | 원격PC sshd 에 PowerShell 서브시스템이 없다 | 원격PC에서 `Enable-RemotePsSsh.ps1` 을 실행한다 |
| `pwsh-missing` | 개발PC에 PowerShell 7 이 없다 | PC 카드의 「설정」 을 누른다. 안 되면 `winget install --id Microsoft.PowerShell --source winget --installer-type wix` 로 설치한다 |
| `key-missing` | 개인키 파일이 없다 | PC 카드의 「설정」 을 누른다(그 경로에 키를 만든다). 이미 만든 키가 있으면 PC 설정의 「개인키 파일」 경로를 확인한다 |

## 되돌리기

| 무엇을 | 어디서 | 명령 |
|---|---|---|
| WinRM 원격PC 설정 | 원격PC 관리자 PowerShell | `powershell -ExecutionPolicy Bypass -File .\Enable-RemotePsWinRM.ps1 -Undo` |
| 개발PC TrustedHosts | 개발PC 관리자 PowerShell | `.\setup\Add-DevTrustedHost.ps1 -Undo` |
| SSH 원격PC 설정 | 원격PC 관리자 PowerShell | `powershell -ExecutionPolicy Bypass -File .\Enable-RemotePsSsh.ps1 -Undo` |
| 개발PC SSH 키 | 개발PC | `%USERPROFILE%\.ssh\remote-ps_ed25519`·`.pub` 파일을 지운다 |

- `Enable-RemotePsSsh.ps1 -Undo` 는 스크립트가 넣은 서브시스템 줄·공개키·방화벽 규칙만 지우고, 원래 있던 `administrators_authorized_keys` 의 권한을 되돌린다. 스크립트가 설치한 OpenSSH 서버·PowerShell 7 은 제거한다.
- 이 도움말 사본(작업 폴더의 `.orca\remote-ps-help\`)은 git 에 잡히지 않는다. 필요 없으면 폴더째 지워도 된다.
