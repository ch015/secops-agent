# 실행 안정성 개선 검토 — 2026-09-08

이 문서는 첫 안정성 패치 시점의 기록이다. 이후 실제 Lead 내부 생성 도구 부재를 확인해
물리적 위임 방식과 제어 도구 배치를 변경했다. 현재 절차와 추가 검증 결과는
[최상위 중계 개선 검토](root-broker-review-2026-09-08.md)를 따른다. 아래 897개 테스트와
2단계 위임 확인 항목은 당시 결과이며 현재 구조의 검증 완료를 뜻하지 않는다.

## 판단과 적용 범위

진단을 시작하기 전에 멈추게 하는 연결 계약과 산출물 상태 관리 결함을 우선 수정했다.
모든 검사를 경고로 바꾸는 안은 채택하지 않았다. 호스트 연결 증거 부재만 관찰 대상으로
분리하며, 실제 권한·대상 범위·검증 독립성·출처·증거·최종 발행 요건은 유지한다.
CISO → OffSec Lead → 독립 전문가 구조와 네이티브 실행은 바꾸지 않았다.

이 작업은 도구 저장소의 구현/문서/합성 테스트 개선이다. 실제 대상 소스는 수정하지 않았고
유료 진단 모델 호출이나 대상 프로젝트의 보안 진단을 재실행하지 않았다.

## 수정한 결함

| 영역 | 기존 문제 | 변경 |
| --- | --- | --- |
| 시작 정책 | hook env/proof 부재가 실제 도구 신원 부재와 혼동됨 | 배포 기본 observe, 명시적 strict 유지; proof/actor 부재를 관찰 기록으로 분리 |
| PreToolUse | observe bind는 가능하지만 직전 훅에서 다시 차단 | 누락된 전송 증거만 관찰 처리; 잘못된 신원·기존 proof 충돌·scope 오류는 계속 거부 |
| 역할/제어 | Scanner 미등록, Claude 후속 제어 도구 누락 | Scanner adapter, Lead SendMessage/TaskStop, 전역 훅 단일 등록 |
| 재개 | 같은 root/engagement prepare도 새 신원 충돌 발생 | 동일 context 재개는 기존 불변 요청 재사용; 새 범위는 새 root |
| 실패 복구 | 실패 예약이 영구 pending으로 남아 대체 호출 초과 | 이유를 남기는 cancel과 1회 연결된 replacement; 실패 기록/예산은 유지 |
| 대규모 | Tier 예약과 실제 산출물 계수의 key/이름이 불일치 | Scanner 네 산출물, Unit VA/Verify, Deep 및 feedback을 각 Tier로 계수 |
| R0.5 | 빈 파일도 완료, 작성 도중부터 불변 파일로 취급 | 수정 가능한 draft → 명시적 finalize → 원자적 최종 파일+해시 영수증 |
| 소스 접근 | 루트 목록은 봉인에 걸리고 400줄 출력이 전체 읽기처럼 보임 | 개별 파일 검사 기반 inventory, 설정/프롬프트/인프라 포함, EOF/다음 페이지 표시 |
| Verifier 도구 | 완료 이후 외부 조회까지 일괄 미지원 | R0.5 후 WebFetch/WebSearch 허용; 외부 변경용 MCP는 Verifier에 등록하지 않음 |
| 위임 지침 | VA/Verifier가 generic 자식을 다시 만들도록 안내 | 대량 인용 분할 검사와 Lead 보조로 변경; 독립 검증 역할은 유지 |
| 발행 입력 | 이전 라운드+통합본+그룹본 중복 합산, mtime 선택 | 최고 전량 snapshot/통합본 우선; 모호하면 명시적 해시 index; 선택/입력 해시 기록 |
| 발행 검사 | 수동과 자동 경로의 정책이 다름 | 같은 최종 게이트 + publish helper; score/evidence/fanout/freshness/대규모 coverage 공통 검사 |
| 미완료 결과 | 최종 보고서가 막히면 결과 전달 경로도 없음 | 점수/안전 판정 없는 PARTIAL 진행 보고서 helper |
| 모델 | native에서도 legacy opus/sonnet/haiku routing이 섞임 | host inherit 기본, root의 명시 모델만 전달, 자식 임의 변경 금지, 요청/실제 모델 분리 |
| 예산/상태 | 모델 무관 가격 추정과 checkpoint 전 budget 종료 | 비용 unknown/null, 알려진 값 누계 표시, 종료 전 checkpoint, 명시적 실패 종류 기록 |
| 경로/설치 | 설치 패키지 engagement 경로, MCP 미사용에도 의존성 요구 | target 하위 명시 경로로 정리; MCP 비활성 시 MCP 설치/smoke 생략 |
| 진단 표시 | 정적 등록 성공을 실제 실행 준비로 오해할 여지 | doctor에 identity/depth/model/hook/publication NOT_PROBED 구분 |

## 의도적으로 유지한 경계

- observe는 샌드박스 승인, `/hooks` 신뢰 처리, 인증 또는 모델 제공자의 정책을 변경하지 않는다.
- 도구 프로세스의 실제 native ID가 없으면 임의 ID/부모 ID를 만들어 계속하지 않는다.
- 다른 그룹/라운드의 02a, 빈 파일, 초안은 R0.5 완료 증거가 아니다.
- 실패/중단/바인딩 성공만으로 VA/Verify 완료, Findings 0건 또는 안전 판정을 만들지 않는다.
- 최종 보고서 오류를 숨기는 대신 진행 상태와 차단 이유를 별도 PARTIAL로 전달한다.
- 기존 engagement와 다른 내용을 덮어쓰거나 예약/예산을 초기화하지 않는다.

## 모델 및 호스트 관련 남은 확인

gpt-5.5와 Claude Opus 4.6/4.8은 요청 모델 식별자를 보존할 수 있으나, 로컬 검사는
그 모델을 실제 계정에서 실행할 수 있다는 보증이 아니다. `resolved_model`은 호스트 응답이
없으면 unknown이다. 호스트의 기본/강제 모델 설정이 실제 모델을 결정할 수 있다.
권한 오류(예: EPERM)와 모델 제공자의 정책 거부는 구분해 기록한다. 거부를 만나면
자동으로 다른 모델로 바꾸거나 동일 진단을 반복하지 않는다.

관련 공식 계약: [Codex hooks](https://learn.chatgpt.com/docs/hooks),
[Codex agent configuration](https://learn.chatgpt.com/docs/agent-configuration/subagents),
[Claude subagents/model/depth/follow-up](https://code.claude.com/docs/en/sub-agents).
훅 actor 환경은 모든 호스트가 보장하는 공통 필드가 아니므로 synthetic payload 테스트로
실제 훅 로딩/신뢰/전체 도구 차단을 인증하지 않는다.

## 검증과 한계

`npm test`의 Node 테스트 **897/897** 및 연결된 자체검사가 임시 복사본에서 통과했다.
그중 설치/네이티브 테스트는 **77/77**, 이번에 추가한 동작 테스트는 **17/17**이다. 추가 동작 테스트는
`scripts/install/test/stability.test.cjs`에 있으며 모델 호출 없이 실제 Node helper와 임시 파일을 사용한다.
핵심 경로: observe/strict, 신원 충돌, 동일 재개, 모델 상속, Scanner, 초안/완료/변조,
소스 pagination/봉인, 예약 취소/대체, 대규모 계수, ledger 선택, PARTIAL,
완료 후 실제 파일 발행, 소스 변경 후 재발행 거부, 예산 종료 후 checkpoint.

별도 확인이 필요한 항목:

- 설치 후 새 Codex/Claude 세션에서 실제 2단계 위임·ID 전달·훅 로딩·모델 접근 확인.
- 대상 프로젝트의 실제 취약점 탐지율, 독립 검증 품질, 라이브 테스트와 최종 보고서 품질.
- Git 출처가 없는 소스 배포본의 최종 발행 정책은 이번 변경에서 확장하지 않았다.
- AST 의존성 전체를 선택 설치하는 구조는 미개편이다. MCP 비활성 분리만 적용했다.
- 같은 root에서 새 engagement로 이동하는 다중 감사 registry는 추가하지 않았다.

합성 저장소의 발행 성공은 위 조건이 충족된 실제 감사 성공을 뜻하지 않는다.
설치 snapshot은 소스 변경을 자동 반영하지 않으므로 선택한 호스트에 재설치하고 새 세션에서 확인한다.
문서 상세/명령은 [설치 가이드](installation.md)와 [공통 실행 계약](../scripts/install/native-execution.md)을 따른다.
