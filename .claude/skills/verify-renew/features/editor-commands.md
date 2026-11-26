# 편집기 명령·실행·이력

사용자는 `.renewtest` 편집기 「명령」 탭에서 명령을 등록·수정·삭제·정렬하고, 「▶ 실행 (N)」 으로 대상 PC 에서 차례로 돌려 명령별 판정·소요를 보며, 실패하면 실패 카드에서 다시·건너뛰기를 고른다. 「이력」 탭은 지난 실행을 보인다.

## Sub-features

- `cmd-list` — 명령 목록(체크·번호·이름·상태·✎✕·설명·스크립트)과 「오류 시」·「재부팅 후 이어서」.
- `cmd-add-edit` — 「＋ 명령」/✎ → 「명령 등록」/「명령 수정」 폼(종류·이름·설명·PowerShell 명령·성공 종료코드·타임아웃·출력 검증) → 「추가」/「저장」.
- `cmd-order-delete` — 행을 마우스로 끌어 다른 행 위에 놓아 순서, ✕ → 「삭제 확인」 으로 삭제. 체크로 포함/제외.
- `run-start-stop` — 「▶ 실행 (N)」·「■ 중지」, 진행 줄 「k/N · 상태」 와 전체 시작·종료·소요.
- `run-fail-card` — 실패 카드의 「이 명령부터 다시」·「건너뛰고 계속」·「로그 위치로」.
- `history` — 「이력」 탭 목록 → 행 → 상세, 「← 목록」·「새로고침」.

## How to get to it (user POV)

- 패널 「명령 세트」 목록에서 세트를 누르거나 탭 바 ＋ 메뉴 「새 Renew 명령 세트」 로 편집기를 연다. 왼쪽 위 탭 「명령」·「이력」.

## Driving it with renew-verify

Preconditions:

- launch(`-Pc <허락받은 원격PC id>`)·doctor ok, `open-set -Name smoke` 로 `smoke` 사본(명령 4개 · 3번 「일부러 실패」 · 오류 시 멈춤)이 열려 있고 대상 PC 콤보가 그 원격PC. 실행하면 그 PC 작업 폴더에 `.runs\<runId>` 실행 기록이 남는다.

- **실행 → 실패 카드.** `$H act -Run <id> -Name 01-run-fail -Steps '[{"click":{"contains":"▶ 실행","role":"단추"}},{"wait":"이 명령부터 다시","timeoutMs":120000}]'`. 1·2번이 성공, 3번이 실패로 멈추고 실패 카드에 「이 명령부터 다시」·「건너뛰고 계속」·「로그 위치로」 가 보인다. 앱 밖에서 결과 폴더(설정 `resultsDir`, 기본 `%LOCALAPPDATA%\RenewTest\results`)의 가장 새 `run.json` 상태가 실패다.
- **건너뛰고 계속.** `$H act -Run <id> -Name 02-run-skip -Steps '[{"click":{"name":"건너뛰고 계속","role":"단추"}},{"wait":"4/4","timeoutMs":60000}]'`. 4번 「마무리」 가 성공하고 진행 줄이 끝 상태다.
- **명령 추가.** `$H act -Run <id> -Name 03-cmd-add -Steps '[{"click":{"name":"＋ 명령","role":"단추"}},{"wait":"명령 등록"},{"set":{"role":"편집","after":"이름"},"value":"verify 추가"},{"set":{"role":"편집","after":"PowerShell 명령"},"value":"''x''"},{"click":{"name":"추가","role":"단추"}},{"wait":"실행 (5)"}]'`. 목록 끝에 「verify 추가」 행이 생기고 「▶ 실행 (5)」 가 된다. 파일에 쓰려면 karina-cli `computer hotkey --app orca --window-id <창 id> --key CmdOrCtrl+S --restore-window` 로 저장한 뒤, 앱 밖에서 세트 사본 파일의 `commands` 길이가 5.
- **타임아웃 칸.** 폼의 타임아웃 칸은 `{"role":"편집","after":"타임아웃(초, 0 = 무제한)"}` 이고 새 명령은 값 `0` 으로 열린다. `-1`·`abc`·`1.5` 로 「추가」 → 칸 아래 텍스트 「0 이상의 정수(초)만 — 0 = 무제한」 과 빨간 테두리, 명령 수는 그대로. `0` 으로 「추가」 → 저장 뒤 파일의 그 명령 `"timeoutSec": 0`(2026-11-26 실측).
- **끌어서 순서 변경.** `$H act -Run <id> -Name 05-drag -Steps '[{"drag":{"name":"마무리","role":"텍스트"},"to":{"name":"PowerShell 판 확인","role":"텍스트"}},{"sleep":800}]'`. tree.txt 의 `목록 항목` 이 `⠿1마무리` 부터 시작한다. 위→아래로 끌면 놓은 행 다음 자리로 간다. 저장 뒤 파일 `commands` 순서도 같다(2026-11-26 실측 — HTML5 drag-and-drop 은 karina-cli drag 로 순서가 안 바뀌어 마우스 이벤트 방식으로 바꿨다).
- **이력.** `$H act -Run <id> -Name 04-history -Steps '[{"click":{"name":"이력","role":"단추"}},{"wait":"실행 이력"}]'`. 위 실행이 목록 맨 위에 있다.

## Gotchas

- 명령 추가·타임아웃 칸 단계는 2026-11-26 이 하니스로 돌렸다. 폼 입력칸은 이름이 없거나 placeholder 가 이름이다 — 앞 라벨 `after`(「이름」·「PowerShell 명령」·「타임아웃(초, 0 = 무제한)」)로 집는다. 실행·실패 카드·이력 단계는 아직 돌리지 않았다 — 처음 돌릴 때 tree.txt 와 맞춘다.
- 편집기 변경은 저장(Ctrl+S) 전까지 파일에 없다 — 파일로 부수 효과를 확인하려면 먼저 저장한다.
- 편집기 대상 PC 콤보는 사용자가 마지막에 고른 PC 로 열린다(launch `-Pc` 의 PC 가 아닐 수 있다). 바꿀 때는 `[{"click":{"role":"콤보 상자","nth":0}},{"sleep":400},{"key":"Up"},{"key":"Return"},{"sleep":800}]` 처럼 드롭다운이 열릴 때까지 기다린 뒤 `Up`·`Down` 으로 옮긴다(2026-11-26 실측 — `Home`·`End` 는 값이 안 바뀐다). 실행 전에 tree.txt 의 첫 콤보 값이 `-Pc` 의 PC(「이름 (호스트)」)인지 확인하고, 아니면 실행하지 않는다.
- 실행 단추 글자는 체크된 수를 담는다(「▶ 실행 (4)」) — `contains` 로 집는다.
- 실행 중에는 대상 PC 콤보가 막힌다. 끝나기 전에 cleanup 하지 않는다 — 먼저 「■ 중지」.
- 결과 폴더는 사용자 설정이다. 이번 실행이 만든 결과 폴더만 확인하고 지우지 않는다(사용자 실행 이력과 섞여 있다).
- 「재부팅 후 이어서」 와 재부팅 명령은 대상 원격PC 를 재부팅한다 — 이 하니스로 재부팅 명령을 돌리지 않는다.
