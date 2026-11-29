# 단계별 지침 분리

현재 로딩 계약과 분리 당시 검증 이력을 함께 기록한다. 과거 설치 방식·테스트 수는
해당 날짜의 기록이다. 현재 Claude/Codex는 모두 고정 스냅샷 + 발견용 심링크를 사용하며,
실제 생성·복구는 [root broker](../scripts/install/native-broker.md),
R0.5 확정·모델·발행은 [공통 실행](../scripts/install/native-execution.md)을 우선한다.

## 적용 범위

1차는 VA·Verifier·OffSec Lead, 2차는 Pentest·Redteam·Feedback·Recon·Parallel Analysis에 적용했다. 기존 이름/진입 경로/frontmatter/tools,
Phase 순서, 예산·봉인·보고서 게이트, 산출물 이름과 템플릿 스키마는 유지한다.
skill-creator의 점진적 로딩 기준을 적용해 상세 절차만 조건부 참조로 옮겼다.

| 진입점 | 분리 전 줄 수 | 현재 줄 수 | 참조 수 |
| --- | ---: | ---: | ---: |
| [VA](../skills/ch015/offsec/va/SKILL.md) | 1368 | 104 | 11 |
| [Verifier](../skills/ch015/offsec/verifier/SKILL.md) | 1037 | 169 | 8 |
| [OffSec Lead](../agents/offsec/offsec-lead.md) | 1083 | 250 | 8 |
| [Pentest](../skills/ch015/offsec/pentest/SKILL.md) | 1574 | 130 | 14 |
| [Redteam](../skills/ch015/offsec/redteam/SKILL.md) | 753 | 157 | 9 |
| [Feedback](../skills/ch015/review/feedback/SKILL.md) | 868 | 214 | 11 |
| [Recon](../skills/ch015/common/recon.md) | 1218 | 112 | 11 |
| [Parallel Analysis](../skills/ch015/common/parallel-analysis.md) | 528 | 119 | 5 |

줄 수는 마지막 개행을 빈 줄로 세지 않는다. 현재 참조 최대 414줄.
8개 진입점 합계는 분리 전 8429 → 현재 1255줄(약 85% 감소), 참조는 총 77개다.
모든 역할을 한 세션에 로드하라는 뜻이 아니며, 기존 500줄 초과 대상 8개의 분리가 완료됐다.
전체 지침 내용은 유지되므로 저장소 전체 토큰 수는 줄지 않으며 실제 실행 컨텍스트 절감률도 아니다.

## 읽기 계약

- 시작: 해당 역할의 진입점 전체를 읽고 현재 Phase를 선택한다.
- 실행 직전: 진입점 표의 해당 참조 전체를 읽는다. 지침 파일을 일부만 읽거나 요약으로 대체하지 않는다.
- 소스/보고서: 기존 selective read를 사용할 수 있다. 지침의 전체 읽기와 구분한다.
- 상태 복구: 진입점 + 현재 Phase 참조를 다시 읽고 역할/대상/round/group/허용 범위를 확인한다.
  기존 역할 소유 산출물에서 미완료 작업과 검증 조건을 대조한다. 파일 존재/요약만으로 완료를 선언하지 않는다.
- 봉인: 방법론 참조와 engagement 결과는 다르다. 참조를 읽어도 I1/I2는 해제되지 않는다.
  R0.5 이전에는 상류 보고서·ledger·index를 복구 입력으로 사용하지 않는다.
- 임의 resume 파일, 쓰기 권한, 봉인 예외를 추가하지 않는다. Native의 `queue`와
  역할 소유 초안/완료 영수증 등 명시된 복구 계약만 사용한다. 압축 후 상태 보존은 보장하지 않는다.

비링크 경로는 기존 스킬/CH015 루트 기준을 유지한다.
예: VA 참조 안의 `deep-analysis.md`는 `offsec/va/deep-analysis.md`이며
`references/deep-analysis.md`가 아니다. Markdown 상대 링크는 이동한 파일 기준으로 조정했다.
Lead 상세는 `skills/ch015/common/offsec-lead/`에 두어 `agents/`의 에이전트 정의와 분리한다.

## 영향도 확인 및 호환성

| 계층 | 확인/변경 |
| --- | --- |
| 스킬·에이전트 | VA/Verifier 진입점, VA Auditor/Verifier 바인딩, Lead 참조 8개 |
| 명령 | VA/Verify/Run/Compliance/Report/Fix/Status/Pentest/Redteam 소비 경로 확인; 점수·Finding·Self-Verify 직접 참조 갱신 |
| 공통 방법론 | context-loading, parallel/large-scale flow, selective-read의 이동한 절차 경로 갱신 |
| 지식·템플릿 | Finding ID 문서 참조 갱신; ledger/report/handoff 스키마와 산출물 이름 유지 |
| 훅·실행기 | 봉인/SoD/발행/예산/runner 동작 변경 없음; 새 참조 Read와 상류 보고서 차단을 훅 회귀로 확인 |
| 테스트·프로파일 | agent-registry가 이동한 호출 예시도 검사; 참조 링크/크기/필수 규칙/매핑 회귀 추가 |
| 설치 | 현재 Claude/Codex 모두 스냅샷 + 심링크; 참조 전량과 진입점 byte 비교; runtime 문서 포함 |

[instruction-routes.json](../skills/ch015/instruction-routes.json)은 경로/로딩 시점/프로파일 단계 목록이다.
실행 시 진입점 표를 읽으며, JSON은 자동 로더나 컨텍스트 삭제 엔진이 아니다.
회귀 테스트가 표와 목록의 일치, 참조 누락을 검사한다.
`npm run profile`은 skills 재고의 문자 기반 추정치다. 에이전트/명령/지식/대상 코드/도구 출력을 포함한 실측치가 아니다.

## 검증 및 한계

`npm test`에 경로·필수 규칙·봉인 호환·설치 전량 동기화 검증을 포함한다.
2026-09-04 **1차** 검증 결과 (VA/Verifier/Lead 분리 시점):

- 오프라인 `npm test`: exit 0. Node 707/707 (MCP 69, hooks 221, runner 27,
  lib 251, AST 128, behavior 5, eval-integrity 6). 기존 669 대비 38개 추가 검사.
- Claude 연결형/Codex 복사형 임시 설치·재설치·참조 전량 byte 비교 및 보조 self-test 통과.
- 수정 Markdown + 신규 참조/구조 문서 68개, 상대 링크 125개 검사: 오류 0.
- root/VA/Verifier/Pentest 스킬 기본 검사, `bash -n`, `git diff --check` 통과.
- 분리 전후 원문 대조: Verifier 절차는 모두 유지. VA/Lead는 상대 링크·소비 경로 4줄과
  컨텍스트 해제/보존 설명 1줄을 의도적으로 갱신했으며 나머지 절차는 보존했다.
- 로그: `/private/tmp/ch015-modularization-20260904.AZbeYE/npm-test.log` (로컬 임시 파일).

테스트의 fresh verifier는 기억 없는 훅 문맥을 재현한 것이며 실제 LLM 압축/복구 실험이 아니다.
탐지율·오탐률·AI 추론 향상은 동일 모델/예산의 독립 평가가 필요하다.

2026-09-04 **2차** 검증 결과 (남은 5개 분리 완료):

- 오프라인 `npm test`: exit 0, Node **768/768**. MCP 69, hooks 223, runner 27,
  lib 310, AST 128, behavior 5, eval-integrity 6. 1차 대비 61개 추가 검사.
- 집중 회귀 112/112, 스킬 기본 검사 4개, 설치/재설치 및 보조 self-test 통과.
- 참조 77개와 진입점의 연결형/복사형 설치 동기화 검증 통과. 글로벌 설치 변경 없음.
- 변경 문서·참조 129개, 상대 링크 232개 검사: 오류 0. `git diff --check` 및 셸 문법 검사 통과.
- `agents/`, `skills/ch015/`, `commands/`의 Markdown 124개 전수 크기 확인:
  500줄 초과 0개. 최대는 context-loading.md 498줄이며, README/지식 문서 전체의 크기 제한을 뜻하지 않는다.
- 원문 분할 구간은 모든 줄을 정확히 한 번 포함하도록 대조했다. 이동 경로/추가 로딩 설명 3줄과
  병렬 격리의 보장 표현 2줄을 의도적으로 갱신했고 나머지 기존 절차는 유지했다.
- 로그: `/private/tmp/ch015-modularization-rest-20260904.CulHfS/npm-test.log` (로컬 임시 파일).

2차로 남은 5개 진입점도 분리했다. 500줄 기준 자체는 품질 보장이 아니며 단계별 의미 단위를 기준으로 나눴다.
Pentest는 승인/dry-run 규칙을 코어에, Feedback은 모드 선택/Phase 맵을 코어에 유지한다.
Recon은 완료 검증을, Parallel Analysis는 fanout 게이트와 R0.5-first 봉인 연계를 필수 로딩으로 명시한다.
Feedback의 규제 최신성 게이트는 상담 본문과 분리하여 필요한 단계에서 직접 읽을 수 있다.
후속 런타임 수정에서 PreToolUse group 전달과 차단 후 복구 안내를 수정했다. 중립 manifest는
현재 소스로 재생성한 기본 정책 inventory와 모든 필드가 일치할 때만 개별 Read를 허용한다.
기타 engagement 파일/검색은 봉인을 유지한다. 상세 Self-Verify의 미관찰/미확정 경로 판정도
reasoning v1과 통일했다. 동작·완료 계약은 [분석 계약](analysis-contract.md)을 참조한다.
핵심 미검증 조건은 [분석 계약](analysis-contract.md)을 우선 적용하며 확정으로 바꾸지 않는다.

위 1·2차 기록은 당시 글로벌 설치를 갱신하지 않은 분리 작업의 결과다.
현재 고정 스냅샷은 소스 갱신 후 호스트별 재설치가 필요하다. `--dev`만 checkout을 직접 참조한다.

## 2026-09-07 호출 연결 보완

- Standard_Flow 피드백은 직전 반환 `storage_paths`를 읽기 전용
  [feedback-handoff.js](../lib/ch015/feedback-handoff.js)로 검사한다. 단일/4그룹/8차원 최초 결과와
  2차 피드백 결과를 구분하며, 누락 파일·잘못된 라운드·반환되지 않은 대체 경로를 차단한다.
  경로 목록은 기존 반환 데이터로 구성해 JSON stdin으로 전달한다. 새 resume 파일은 만들지 않는다.
- 그룹별 이의 목록은 0건도 파일로 반환한다. Lead가 목록을 취합하고 Verifier에는 R0.5 이후
  읽을 봉인 경로 목록만 전달한다. 기존 단일 피드백 정책과 예산·봉인은 유지한다.
- 초기/피드백/Parallel Verify 호출문은 R2/R3/R3.5와 최종 R5를 포함한다.
  점수·PoC·Risk Acceptance의 이동 전 섹션 참조도 상세 파일로 연결했다.
- 스윕의 요청별 안전 조건을 단일 계약으로 정리했다. 빈 body를 무변경으로 간주하지 않으며
  프로덕션 변경 요청·효과 불명 요청을 실행하지 않는다. 생략·표본 범위는 결과에 남긴다.
- 입력 연결 테스트는 실제 임시 산출물에 검사기를 실행한다. 문서 연결 테스트는 생산/소비
  파일명과 단계별 필수 입력을 대조한다. 파일 검사는 내용의 완결성이나 취약점 판정을 인증하지 않는다.

이 보완은 자동 참조 로더·HTTP 실행 강제기·실제 모델 압축 복구 검증을 추가하지 않는다.
검사기는 Lead가 호출하는 보조 도구이며 훅에서 모든 handoff에 자동 강제되지는 않는다.
