# 편집기 콘솔·로그

사용자는 편집기 오른쪽 위 PowerShell 콘솔에 명령을 쳐 대상 PC 에서 바로 돌려 보고(원격 세션은 변수·현재 폴더 유지), 오른쪽 아래 로그 창에서 실행 출력·원격 로그 파일·이벤트 로그를 본다. 두 창은 ▾ 로 접고 편다.

## Sub-features

- `console-run` — 「명령 입력 후 Enter (↑↓ 이전 명령)」 칸에 입력 → Enter 또는 「실행」 → 출력. 줄 1 은 `PS>` 경로, 줄 2 는 입력.
- `console-session` — 세션 콤보 「원격 세션(관리자)」/사용자 세션, 「Ctrl+C」·「지우기」·「새 세션」·「⧉ 터미널로 열기」.
- `logs-source` — 로그 원본 콤보(실행 출력·원격 로그·이벤트 로그), 수준 콤보, 「검색」 칸.
- `pane-fold` — 「PowerShell 창 접기/펼치기」·「로그 창 접기/펼치기」(▾). 접힘 상태는 다시 열어도 유지된다.

## How to get to it (user POV)

- 세트를 연 편집기의 오른쪽 영역. 별도 진입 없음.

## Driving it with remote-ps-verify

Preconditions:

- launch·doctor ok, `open-set -Name smoke` 로 세트가 열려 있고 대상 PC 콤보가 켜진 원격PC. 상태를 바꾸는 콘솔 명령·세트 실행은 launch `-Pc` 로 허락받은 PC 에서만 한다.

- **콘솔 실행.** `$H act -Run <id> -Name 01-console -Steps '[{"set":{"role":"편집","name":"명령 입력 후 Enter (↑↓ 이전 명령)"},"value":"$PSVersionTable.PSVersion.Major"},{"click":{"name":"실행","role":"단추"}},{"wait":"5","timeoutMs":30000}]'`. 콘솔 출력에 `5`(Windows PowerShell 5.1)가 보인다.
- **변수 유지.** 같은 방식으로 `$x = 42` 실행 뒤 `$x` 실행 → 출력 `42`(원격 세션). 사용자 세션으로 바꾸면 유지되지 않는다.
- **접기.** `$H act -Run <id> -Name 02-fold -Steps '[{"click":{"name":"▾","role":"단추","nth":0}},{"sleep":300}]'`. PowerShell 창 본문이 사라지고 로그 창이 위로 늘어난다. 같은 단추로 다시 편다.
- **명령별 실행 출력.** 세트를 실행한 뒤 `$H act -Run <id> -Name 03-log-cmd3 -Steps '[{"click":{"name":"실행 출력에서 볼 명령","role":"콤보 상자"}},{"key":"Down"},{"key":"Down"},{"key":"Down"},{"key":"Return"}]'`(「전체 명령」 아래로 Down n 번). tree.txt 에 `콤보 상자 실행 출력에서 볼 명령 = 3. 일부러 실패` 이고 로그 줄이 모두 `[3]`. 「전체 명령」 은 click → `Home` → `Return`. 이 콤보는 원본이 「실행 출력」 일 때만 보인다(2026-11-26 실측).
- **로그 원본.** `[{"click":{"role":"콤보 상자","after":"로그"}},{"sleep":400},{"key":"Down"},{"key":"Down"},{"key":"Down"},{"key":"Return"}]` 로 마지막 원본(이벤트 로그)을 고르고(`End` 는 안 먹는다) 화면을 찍는다.

## Gotchas

- 이 기능의 조작 단계는 2026-11-26 트리에서 본 이름으로 썼지만 아직 이 하니스로 끝까지 돌리지 않았다 — 처음 돌릴 때 출력 줄 이름을 tree.txt 로 맞춘다.
- `wait` 는 범위 안 모든 이름·값을 본다 — `5` 처럼 짧은 문자열은 다른 글자에도 걸린다. 출력에만 나오는 문자열(예 `Write-Output verify-<id>`)을 쓴다.
- 콘솔 입력칸 set-value 만으로는 실행되지 않는다 — 「실행」 단추를 누르거나 `{"key":"Return"}` 을 보낸다.
- 접힘 상태는 편집기 localStorage(`remoteps.fold`)에 남는다 — 접은 채 끝내지 말고 다시 편다(사용자 화면이 접힌 채 남는다).
- 「⧉ 터미널로 열기」 는 Orca 터미널을 새로 연다 — 열었으면 그 터미널을 닫는다.
