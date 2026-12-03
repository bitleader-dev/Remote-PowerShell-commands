# Remote PowerShell Commands 검증 지도

이 폴더는 Remote PowerShell Commands 플러그인의 사용자 기능을 검증하는 유지 대상 정본이다. 조작하기 전에 이 색인을 읽고, 맞는 기능 파일을 조작법으로 쓴다. 명령은 모두 `../helpers/remote-ps-verify.ps1`(아래 `$H`)이다.

## 기본 전제

- 사용자의 Orca 가 떠 있고, `$H launch -Root <레포>` 가 ok 이며 `$H doctor -Run <id>` 의 checks 가 모두 참이다.
- 편집기 기능은 `$H open-set -Run <id> -Name smoke` 로 `src\domain\fixtures\smoke.renewtest` 사본을 연 상태에서 시작한다. 대상 PC 콤보는 사용자가 마지막에 고른 원격PC(없으면 목록 첫 PC)로 열린다.
- 대상은 원격PC 뿐이다. 원격에 쓰는 시나리오(실행·올리기·삭제)는 사용자가 허락한 원격PC 를 launch `-Pc <pcId>` 로 정하고, 그 PC 가 켜져 있을 때만 돈다. 아니면 실패로 보고한다. 읽기만 하는 시나리오(목록·콤보·패널)는 켜진 원격PC 아무것으로 돈다.
- 이번 실행이 만들지 않은 PC·파일·탭은 조작하지 않는다.

## 조작 규칙

- 요소는 이름·역할·앞 라벨(`after`)로 집는다. 요소 번호를 적지 않는다.
- 편집기는 `-Scope editor`(기본), 패널은 `-Scope window` 에 `"after":"원격PC"` 를 붙여 Orca 자체 단추와 가른다.
- `<select>`(대상 PC·오류 시·콘솔 세션·로그 원본)는 `choose`(클릭 → 0.4초 → `Up`·`Down` → Return)로 바꾼다.
- 조작 중 레포 파일을 고치지 않는다 — Orca 가 플러그인을 다시 읽어 편집기 상태가 처음으로 돌아간다.

## 증명과 건너뜀 보고

- 조작 전·후 스크린샷과 tree.txt 를 함께 남긴다. 값을 바꾼 증명은 앱 밖(파일·`pcs.list`·결과 폴더)에서 다시 읽은 결과를 붙인다.
- 증거마다 기능 ID 와 쓴 진입 경로를 적는다.
- 닿지 못한 경로는 시도한 명령과 채우지 못한 전제(원격PC 꺼짐 등)와 함께 보고한다. 건너뛴 경로를 다른 경로로 검증했다고 보고하지 않는다.

## 기능 파일 규칙

기능 파일은 H1 과 사용자에게 보이는 동작 한 문단으로 시작하고, H2 넷을 이 순서로 쓴다: `Sub-features` · `How to get to it (user POV)` · `Driving it with remote-ps-verify` · `Gotchas`. 소스 경로는 아래 색인의 「닿는 코드」 열에만 둔다.

## 기능

| 기능 | 무엇을 | 닿는 코드(바뀌면 이 기능을 돈다) |
|---|---|---|
| [편집기 파일 탭](./editor-files.md) | 원격 파일 목록·새 폴더·삭제·올리기(진행·취소)·내려받기·로그로 보기 | `ui/editor/main.ts` · `ui/editor/view.ts` · `ui/editor/style.ts` · `src/infra/upload.*` · `src/infra/fileOps.*` · `src/infra/localPicker.*` · `src/infra/bridge.*` · `src/infra/sessions.ts` · `src/worker.ts` · `ps/bridge.ps1` |
| [편집기 명령·실행·이력](./editor-commands.md) | 명령 등록·수정·삭제·순서, 실행·중지, 실패 카드, 이력 탭, 상태바 | `ui/editor/main.ts` · `ui/editor/view.ts` · `ui/editor/sync.ts` · `ui/editor/style.ts` · `src/domain/*` · `src/infra/psExecutor.ts` · `src/infra/results.*` · `src/infra/reboot.*` · `src/infra/snapshotOps.ts` · `src/infra/collect*` · `src/worker.ts` · `ps/bridge.ps1` |
| [편집기 콘솔·로그](./editor-console-logs.md) | PowerShell 콘솔(원격 세션·사용자 세션), 로그(실행 출력·원격 로그·이벤트 로그), 접기 | `ui/editor/main.ts` · `ui/editor/view.ts` · `src/infra/console.*` · `src/infra/logTail.*` · `src/infra/terminalCommand.*` · `src/infra/userTask*` · `src/worker.ts` · `ps/bridge.ps1` |
| [패널 원격PC](./panel-pcs.md) | PC 목록·추가·수정·삭제·연결 확인·WinRM 스위치·「설정」 | `ui/panel/panel.tsx` · `src/infra/pcStore.*` · `src/infra/devSetup.*` · `src/infra/connectError.*` · `src/infra/remote.*` · `src/infra/childEnv.*` · `src/infra/sessions.ts` · `src/worker.ts` |
| [패널 명령 세트·도움말](./panel-sets-help.md) | 명령 세트 목록·열기, 새 명령 세트, 도움말 탭, setup 폴더 | `ui/panel/panel.tsx` · `src/infra/helpDoc.ts` · `docs/help.md` · `samples/new.renewtest` · `orca-plugin.json` · `src/worker.ts` |
