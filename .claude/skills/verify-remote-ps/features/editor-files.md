# 편집기 파일 탭

사용자는 `.renewtest` 편집기 왼쪽 「파일」 탭에서 대상 PC 의 원격 폴더를 보고, 개발PC 파일·폴더를 올리고(진행 막대·n/N·지금 파일·「취소」), 원격 파일을 내려받거나 로그로 본다.

## Sub-features

- `files-list` — 「원격 경로」 의 파일·폴더 목록을 「목록」 으로 읽고 「상위」 로 올라간다.
- `files-mkdir` — 「새 폴더 이름」 칸의 이름으로 원격 경로 안에 폴더를 만든다.
- `files-upload` — 「개발PC 경로」 의 파일·폴더를 `원격 경로\<이름>` 으로 올린다. 하위·빈 폴더까지 같은 구조다.
- `files-upload-progress` — 올리는 동안 막대·%·「n/N · 지금 파일」·「취소」 가 보이고 「올리기」 가 막힌다. 끝나면 「올리기 완료 · n/N」.
- `files-upload-cancel` — 「취소」 로 바로 멈추고 「취소됨 · n/N 올림」. 보내던 파일은 원격에서 지우고 이미 올린 파일은 남긴다.
- `files-pick` — 「파일」·「폴더」 단추가 Windows 선택 창을 띄워 개발PC 경로를 채운다.
- `files-download` · `files-tail` · `files-delete` — 목록 행의 「내려받기」·「로그로 보기」·「삭제」(→「삭제 확인」).

## How to get to it (user POV)

- 편집기 왼쪽 위 탭 줄의 「파일」 단추를 누른다.
- 대상 PC 는 편집기 맨 위 콤보에서 고른다(실행 중에는 바꿀 수 없다).

## Driving it with remote-ps-verify

Preconditions:

- launch(`-Pc <허락받은 원격PC id>`)·doctor ok, `open-set -Name smoke` 로 세트가 열려 있고 대상 PC 콤보가 그 원격PC. 아래 `<workDir>` 은 `pcs.list` 의 그 PC `workDir` 이다.
- `$H make-data -Run <id> -Count 1500 -SizeKB 64` 로 올릴 폴더 `<증거>\data\remote-ps-verify-<id>` 가 있다(출력 `path`).

- **탭 열기·경로 입력.** `$H act -Run <id> -Name 01-files-ready -Steps '[{"click":{"name":"파일","role":"단추"}},{"sleep":500},{"set":{"role":"편집","after":"원격 경로"},"value":"<workDir>"},{"set":{"role":"편집","name":"올릴 파일·폴더, 또는 내려받을 폴더"},"value":"<make-data path>"}]'`. tree.txt 에 `편집 = <workDir>` 와 개발PC 경로 값이 있고 「올리기」 단추가 보인다.
- **올리기 진행 중.** `$H act -Run <id> -Name 02-upload-running -Steps '[{"click":{"name":"올리기","role":"단추"}},{"wait":" · part-","shot":true,"timeoutMs":60000}]'`. 스크린샷에 진행 막대·%·「n/1501 · part-NNN.bin」·「취소」 가 보이고, tree.txt 에 「취소」 단추가 있다.
- **완료.** `$H act -Run <id> -Name 03-upload-done -Steps '[{"wait":"올리기 완료","timeoutMs":120000}]'`. 「올리기 완료 · 1501/1501」·100% 가 보이고 「취소」 단추가 사라진다. 앱 밖에서 `orca plugin dev request <루트> files.list --data '{"pcId":"<pcId>","path":"<workDir>\\remote-ps-verify-<id>"}'` 에 `empty`·`sub` 폴더와 part 파일들이 있다(하위 폴더는 같은 요청을 그 경로로 다시 한다).
- **취소.** 원격 대상 폴더를 지운 뒤 `$H act -Run <id> -Name 04-upload-cancel -Steps '[{"click":{"name":"올리기","role":"단추"}},{"wait":" · part-"},{"click":{"name":"취소","role":"단추"}},{"wait":"취소됨","timeoutMs":30000}]'`. 「취소됨 · n/1501 올림」 이 보이고, 앱 밖 파일 수가 n 이다(n < 1501).
- **목록.** `$H act -Run <id> -Name 05-files-list -Steps '[{"click":{"name":"목록","role":"단추"}},{"wait":"remote-ps-verify-<id>"}]'`. 목록에 `remote-ps-verify-<id>` 폴더 행이 있다.

## Gotchas

- 같은 공유기의 원격PC 로 올리는 것도 빠를 수 있다 — 개발PC 대상일 때 300×1MB 가 몇 초에 끝나 진행 중을 놓쳤다(2026-11-26 실측). 작은 파일을 많이(1500×64KB) 쓰고, 진행 중 증거는 `"shot":true` wait 를 마지막 단계로 둔다.
- 「원격 경로」 칸은 이름이 없다 — `"after":"원격 경로"` 로 집는다. 「파일」 은 탭 단추와 선택 단추 둘이다 — 탭은 파일 탭이 열리기 전 첫 번째, 선택 단추는 `"after":"개발PC 경로"`.
- `files-pick` 은 Windows 선택 창(편집기 밖 창)을 띄운다 — 이 하니스는 그 창을 조작하지 않는다. 경로는 set 으로 넣는다. 선택 창 경로는 `verified-unreachable`.
- 진행 알림은 0.25초 간격으로 모인다. 「n/N」 숫자는 건너뛰며 오른다.
- 같은 PC 에 이미 올리는 중이면 새 올리기는 「이 PC 에 올리는 중이다」 오류다.
- 내려받기·삭제·로그로 보기는 아직 이 하니스로 돌리지 않았다 — 처음 돌릴 때 tree.txt 로 행 단추 이름을 맞춘다.
