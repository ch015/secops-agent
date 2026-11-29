# 역할별 SKILL.md → 참조 문서 대조표

작성일: 2026-10-22

패키지·스킬 이름과 경로는 2026-10-29의 `pen-agent` 명칭으로 갱신했다.

원본 code-pentester의 분석 역할별 스킬이 포팅본 `packages/pen-agent/resources/skills/ch015/`에 온전히 vendored 되었는지, 각 SKILL.md의 Phase별 참조 문서가 실제로 존재하고 매핑되는지 대조한 결과다.

- 검증 범위: 5개 분석 역할(va / verifier / pentest / redteam / feedback)의 `SKILL.md` Phase 표 참조.
- 검증 방법: 각 역할 `references/` 디렉터리 파일과 SKILL.md가 참조하는 문서를 대조. `npm run test:skills`의 링크 해석 테스트가 10개 호스트 진입점에서 도달 가능한 모든 마크다운 링크의 패키지 내부 존재를 보증한다.
- 결과: **5개 역할 모두 `references/` 파일 수 = Phase 표 참조 수. orphan·dangling 0건.**
- 공통 참조: 각 역할 SKILL.md는 Phase 참조 외에 `common/recon.md`, `common/evidence-verification.md`, `docs/analysis-contract.md`를 함께 참조한다(모두 존재).

## ① VA — `pen-agent-va` → `offsec/va/SKILL.md` (references 11)

| Phase | 트리거 | 참조 문서 |
|---|---|---|
| 0.8 (ast 모드) | AST 사전분석 | `references/ast-preanalysis.md` |
| 1 / 2~3 | 아키텍처 진입·확장 모듈 | `references/architecture.md` |
| 3.5 | 점수 산출 전 필수 검증 | `references/self-verification.md` |
| 4 | 점수 재계산/이행점검 | `references/scoring.md` |
| 4.5 | 보고서 작성 전 증거 | `references/evidence.md` |
| 4.7 | ledger + plan 생성 | `references/ledger.md` |
| 5 / 5T | 보고서/Negative/Tier | `references/report.md` |
| 5.1 | 인덱스 확인/핸드오프 | `references/handoff.md` |
| 5B | full audit 완료 | `references/baseline.md` |
| 5R | 규제 Finding 존재 | `references/regulatory.md` |
| 첫 후보 기록 전 | Finding 구조 | `references/finding-structure.md` |

보조: `depth/`(7) · `principles/`(4) · `checklists/`(4 yaml) · 상위 `compliance/concurrency/deep-analysis/regulatory/supply-chain.md`

## ② Verifier — `pen-agent-verifier` → `offsec/verifier/SKILL.md` (references 8)

| Phase | 트리거 | 참조 문서 |
|---|---|---|
| R0-sealed → R0.5 | 상류 결과 열람 전 독립 패스 | `references/autonomous.md` |
| R0.5 → R0 | 산출물/게이트 확인 후 | `references/ingestion.md` |
| R1-Unified | 증거/taint/응답/라이브 감사 | `references/evidence-audit.md` |
| R1.5~1.8 | R1 후반 컨텍스트 감사 | `references/context-audit.md` |
| R2~R3.5 | 의존성+민감도 점수 | `references/dependency-scoring.md` |
| R4 | 자율×VA×Raw 교차 분석 | `references/gap-diff.md` |
| R5 | 검증 보고서·차단 시 보완 | `references/report.md` |
| R1/R4 | 보상 제어 완화 주장 | `references/compensating-controls.md` |

## ③ Pentest — `pen-agent-pentest` → `offsec/pentest/SKILL.md` (references 14)

| Phase | 트리거 | 참조 문서 |
|---|---|---|
| 1 | 아키텍처 + M9/M10 | `references/architecture.md` |
| 2 | 심층 분석 + 체인 | `references/attack-chains.md` |
| 3 | 공격 카테고리 | `references/attack-categories.md` |
| 3.5 | 프로젝트 고유 추론 | `references/creative-reasoning.md` |
| 3.8 | POC 전 라우팅 플랜 | `references/routing-plan.md` |
| 4 | POC 생성 | `references/poc.md` |
| 4.5 | POC 자체 검증 | `references/self-verification.md` |
| 6.0 | `--url` 안전 전제 후 스윕 | `references/endpoint-sweep.md` |
| 6 | 인증/응답/State Delta | `references/live-evidence.md` |
| 6 | Route A~F 통합 검증 | `references/live-routing.md` |
| 6 | HTTP 요청 구성 | `references/live-requests.md` |
| 첫 라이브 요청 전 | 계정/승인/환경 | `references/live-interaction.md` |
| 5R | 규제 Finding | `references/regulatory.md` |
| 첫 Finding 전 | Finding 구조 | `references/finding-structure.md` |

## ④ Redteam — `pen-agent-redteam` → `offsec/redteam/SKILL.md` (references 9)

| Phase | 트리거 | 참조 문서 |
|---|---|---|
| 0 | 인프라 설정 정찰 | `references/infrastructure-recon.md` |
| 1 | AS1~AS5 공격 표면/격리 | `references/attack-surface.md` |
| 2 | MITRE ATT&CK 경로 | `references/attack-paths.md` |
| 3~4 | 코드/설정 가능성·심층 | `references/exploit-deep-analysis.md` |
| 4.5 | 도달성/보상 제어 | `references/self-verification.md` |
| 4.6 | VA Pending.REDTEAM 수신 | `references/va-escalation.md` |
| 5R | 규제 Finding | `references/regulatory.md` |
| 첫 Finding 전 | Finding 구조 | `references/finding-structure.md` |
| 6 | Detection Signals/SOC | `references/detection-signals.md` |

## ⑤ Feedback — `pen-agent-feedback` → `review/feedback/SKILL.md` (references 11)

| Phase | 트리거 | 참조 문서 |
|---|---|---|
| 0 | 입력/모드/도메인/관할 | `references/input-normalization.md` |
| 1 | 위협 표면 매핑 | `references/threat-surface.md` |
| 2 | 표준/규제 바인딩 | `references/standard-binding.md` |
| 3 (opinion) | 의견서 생성 | `references/opinion.md` |
| 3 (review) | 검토서 생성 | `references/review.md` |
| 3 (consultation) | 상담 생성 | `references/consultation.md` |
| 2~3 규제 | 최신성 확인 | `references/regulatory-currentness.md` |
| 4 | 수정 코드 예시 | `references/code-exemplification.md` |
| 5 | 체크리스트 조립 | `references/checklist.md` |
| 6 | 최종 출력/revision | `references/output-formatting.md` |
| 시작/전환 | 외부 지식 로딩 | `references/context-loading.md` |

## 종합

| 역할 | 호스트 진입점 | references 수 | 매핑 | 에이전트 프로파일 |
|---|---|---|---|---|
| VA | pen-agent-va | 11 | 완전 | `va-auditor` |
| Verifier | pen-agent-verifier | 8 | 완전 | `verifier` |
| Pentest | pen-agent-pentest | 14 | 완전 | `pentester` |
| Redteam | pen-agent-redteam | 9 | 완전 | (스킬만, 프로파일 미등록) |
| Feedback | pen-agent-feedback | 11 | 완전 | (스킬만, 프로파일 미등록) |

- `compliance`/`fix`/`report`/`status`는 전용 분석 스킬 디렉터리 없이 `resources/commands/*.md`를 참조하는 경량 진입점이라 Phase 참조 체인이 없다. `reporter` 프로파일은 `pen-agent-report`를 로드한다.
- CISO/OffSec-Lead 계층은 런타임 구조가 아니라 선택 스킬 `pen-agent`의 오케스트레이션 플레이북으로 부모 세션이 수행한다. 상세는 [실행 계약](../packages/pen-agent/runtime.md) 참고.

## 참고: dangling 참조의 성격

전체 스킬 문서 스캔에서 남는 깨진 참조는 모두 스킬 참조 문서가 아니다: (1) 진단 실행 시 생성되는 산출물 파일명(`*_result.md`, `*_report.md`, `*.template.md`), (2) 사용법 예시 입력 경로, (3) 포팅하지 않은 원본 구현체(`lib/ch015/**/*.js`, `scripts/install/*.cjs`, `*.sql`, hooks), (4) 상위 저장소 루트 파일(`CH015.md`, `CLAUDE.md`). ③④는 주로 `resources/docs/`의 아카이브성 설계·리팩터링 리포트 안에 있으며 분석 워크플로 체인과 무관하다.
