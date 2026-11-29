# CH015 문서 안내

현재 사용 지침과 과거 설계·검증 기록을 구분한다. 실행 시 이 문서 전체나 과거 기록을
한꺼번에 로드할 필요는 없다. 설치형 실행의 우선순위는
[런타임 계약](../scripts/install/runtime-contract.md) →
[공통 실행](../scripts/install/native-execution.md) →
현재 호스트 연결 문서와 현재 역할/Phase 참조다.

## 현재 사용 가이드

| 목적 | 문서 |
| --- | --- |
| 개요·명령·워크플로 | [English](../README.md), [한국어](../README.ko.md) |
| Claude/Codex 설치·삭제·재설치·구형 등록 이전 | [설치 가이드](installation.md) |
| 역할별 네이티브 실행·R0.5 확정·발행 | [공통 실행](../scripts/install/native-execution.md) |
| CISO 생성·Lead 후속 호출·중계 복구 | [Root broker](../scripts/install/native-broker.md) |
| 호스트별 연결 | [Codex](../scripts/install/codex-native.md), [Claude](../scripts/install/claude-native.md) |
| observe·모델·예산·외부 연동 설정 | [설정 가이드](configuration-guide.md) |
| 런타임 변수·usage·역할/round/group 전달 | [Agent 환경](agent-runtime-env.md) |
| AST 설치·지원 범위·부분 실패 | [AST 가이드](ast-mode-setup.md) |
| 증거·후보 reasoning v3·보고서 판정 | [분석 계약](analysis-contract.md) |
| 진입점·77개 상세 참조·압축 후 복구 | [지침 구조](instruction-layout.md) |
| 소스 트리·구성 요소 | [디렉토리 구조](directory-structure.md) |
| 오류 복구·배치·멀티 레포 분석 | [규모별 분석과 복구](analysis-at-scale.md) |
| 부분 결과·멀티 레포 Finding 보존 | [로컬 원장 내보내기](finding-ledger-export.md) |
| 외부 실행·SQLite·snapshot diff·관측/outbox | [분석 저장소](analysis-storage.md) |
| 대규모 소스 커버리지 게이트 | [Coverage at Scale](coverage-at-scale-plan.md) |

## 현재 동작에서 혼동하지 않을 점

- 논리적 위임은 CISO → Lead → 전문가다. 물리적 생성은 root CISO가 담당하며
  Lead와 전문가가 형제 세션이다. Lead의 `DELEGATION_REQUIRED`는 정상 인계다.
- 배포 기본은 observe다. 훅 증거 누락은 관찰 기록으로 남기지만 신원 충돌·권한·
  제공자 정책·예산·필수 증거 게이트까지 무시하지 않는다.
- Native 모델 기본은 inherit다. GPT-5.5/Claude Opus 등 사용자가 선택한 모델을
  임의 변경하지 않는다. 요청 모델, 호스트 보고 모델, 실제 사용 가능성은 별개다.
- 새 native R0.5는 초안 → `finalize-autonomous` → 최종 파일/해시 영수증이다.
  파일 존재나 도구 exit 0만으로 전체 검토 완료를 선언하지 않는다.
- 발행은 `publication-draft.md` → 최종 게이트 → `publish`다.
  `interim`의 PARTIAL 기록에는 확정 점수나 안전 판정을 발행하지 않는다.
- Kiro 실행은 제거됐으며 소유권 영수증이 있는 과거 등록의 제거만 남아 있다.
- 설치 갱신은 각 호스트의 재설치와 새 세션이 필요하다. 고정 스냅샷이나 실행 중
  engagement는 저장소의 문서 수정만으로 바뀌지 않는다.

## 저장소·연계 설계

- [실행 구조 리팩토링 검토안](refactoring-review-2026-10-14.md): 역할·실행·데이터 책임의
  단계적 교체, 기존 자산 재사용, 호스트 제약, 평가·전환·롤백 기준. 제안이며 현재 실행 정책이 아니다.
- [리팩토링 기준선·호스트 확인 기록](refactoring-baseline-2026-10-14.md): 기존 실행의 시각·사용량
  관측 한계와 비교평가 준비 조건. 실제 모델 비교나 호스트 실검증 완료를 뜻하지 않는다.
- [외부 실행 디렉터리와 SQLite 분석 상태](analysis-storage-plan.md): 합의한 외부 저장 구조와
  실행별 `state.db` 설계, 오류 복구·이행 기록. 현재 명령은 저장소 안내를 참조한다.
  근거 기반 동일성 검토·후보 검색·재전송 설계. 원격 연동과 RAG는 후속 범위다.

## 과거 설계·검증 기록

아래 숫자·모델·정책·로컬 경로는 각 기록 시점에 한정된다.
과거 테스트 성공이나 계획 문서를 현재의 실환경 정상 동작 인증으로 해석하지 않는다.
로컬 임시 로그/engagement 경로는 다른 checkout에서 존재하지 않을 수 있다.

| 기록 | 의미 |
| --- | --- |
| [2026-09-04 분석 신뢰성 개선](analysis-reliability-improvements-2026-09-04.md) | AST/후보/상태 계약과 당시 회귀 검증 |
| [지침 분리 1·2차](instruction-layout.md#검증-및-한계) | 분리 당시 줄 수·설치 방식·707/768개 테스트 이력 |
| [2026-09-08 런타임 안정화](runtime-stability-review-2026-09-08.md) | 기본 observe·모델 상속·완료/복구 계약 검토 |
| [2026-09-08 root broker](root-broker-review-2026-09-08.md) | Lead의 중첩 생성 도구 의존 제거와 중계 회귀 |
| [Resilience 설계안](resilience-adoption-plan.md) | 제안과 재검토 기록; 예시 명령은 지원 기능 선언이 아님 |

## 현행화 기준 (2026-09-22)

외부 실행·SQLite 논리 산출물·native binding·보고서 업로드 범위는
[분석 저장소](analysis-storage.md)를 기준으로 안내한다. 원장 내보내기는 새 DB 실행과
legacy 파일 실행의 백업 방법을 구분한다. 실제 외부 시스템 전송기는 아직 없다.
문서 현행화는 실행 정책이나 예산 설정을 바꾸지 않는다. 테스트 수치는 아래 날짜별 검증 기록이다.

## 과거 문서 점검 기록 (2026-09-09)

기준 구현은 `452d6f7`이다. Git 추적 Markdown 경로 196개(기존 README 심링크 포함)에 대해 로컬 상대 링크를
검사하고, README·시스템·에이전트·커맨드·스킬/77개 참조·템플릿·지식·설치
문서에서 실행 구조/모델/봉인/보고서 관련 설명을 교차 점검했다.
본 안내 추가 후 Markdown 경로는 197개다. 템플릿의 `{{req_anchor}}`는 렌더링 전
자리표시자이며 실제 고정 링크와 구분한다. 외부 사이트 링크의 가용성 검사는 하지 않았다.

이번 수정은 구현 계약과 문서를 맞춘 것으로, 게이트를 완화하거나 모델을 변경하지 않는다.
검증은 `npm test`와 문서 경로/지침 연결 검사다. 실사용 모델 호출·라이브 공격·외부
티켓/메시지 발송은 이 문서 점검에 포함하지 않는다.
Git에서 제외된 내부 보고서/과거 개인 문서와 `.isekai/` 상태는 공개하거나 변경하지 않는다.

2026-09-09 수정본 검증: 전체 `npm test` exit 0, Node **924/924**
(MCP 69, hooks 252, runner 27, lib 333, AST 128, installer/native 104,
behavior 5, eval-integrity 6), 실패·스킵 0. 보조 자체 검사도 통과했다.
집중 실행 130개는 전체 924개에 포함되므로 별도로 합산하지 않는다.
Verifier 스킬 기본 검사도 통과했으며 이는 모델의 실제 판단 능력 검증은 아니다.
