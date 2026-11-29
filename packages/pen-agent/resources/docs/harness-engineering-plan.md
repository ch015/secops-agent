# CH015 하네스 엔지니어링 고도화 기획

| 항목 | 내용 |
|------|------|
| 작성일 | 2026-02-25 |
| 버전 | 1.0 |
| 작성 | CH015 AI Security Firm |
| 배포 대상 | 프로젝트 오너, 보안 담당자 |

---

## 배경

CH015는 현재 에이전트 정의(agents/), 스킬(skills/), 커맨드(commands/)로 구성된 프롬프트 기반 보안 진단 시스템이다. 진단 품질은 스킬의 방법론 정의에 전적으로 의존하며, 결과의 정량 평가, 회귀 방지, 실행 자동화, 프롬프트 버전 관리 체계가 없다.

하네스 엔지니어링은 이 시스템을 **측정 가능하고, 반복 가능하고, 지속 개선 가능한** 구조로 전환하는 것을 목적으로 한다.

---

## 전체 아키텍처

```mermaid
graph TB
  subgraph promptHarness [Prompt Harness]
    SkillRegistry["Skill Registry"]
    VersionControl["Version Control"]
    ABTest["A/B Test Config"]
  end

  subgraph executionHarness [Execution Harness]
    Runner["Pipeline Runner"]
    Orchestrator["Orchestrator"]
    StateManager["State Manager"]
  end

  subgraph testHarness [Test Harness]
    UnitTests["Unit Tests"]
    IntegrationTests["Integration Tests"]
    RegressionSuite["Regression Suite"]
  end

  subgraph evalHarness [Eval Harness]
    DatasetManager["Dataset Manager"]
    Scorer["Scorer"]
    Dashboard["Dashboard"]
  end

  SkillRegistry --> Runner
  ABTest --> Runner
  Runner --> UnitTests
  Runner --> Scorer
  UnitTests --> RegressionSuite
  Scorer --> Dashboard
  VersionControl --> ABTest
```

---

## 1. Test Harness — 파이프라인 자체 품질 검증 `[부분 구현 — fixtures만 존재, 러너 미구현]`

### 목적

스킬/에이전트를 변경했을 때, 기존 진단 품질이 저하되지 않음을 자동으로 검증한다.

### 주요 모듈

- **Skill Unit Test**: 개별 스킬(VA, Pentest, Verify, Red Team)에 고정된 코드 스니펫을 입력으로 주고, 기대 Finding이 도출되는지 검증
  - 입력: `fixtures/{skill}/{case}.input.md` (코드 스니펫 + 프로젝트 구조)
  - 기대: `fixtures/{skill}/{case}.expected.yaml` (Finding ID, 심각도, 차원, 증거 패턴)
  - 판정: 기대 Finding 포함 여부 (recall), 오탐 수 (precision)
- **Pipeline Integration Test**: VA -> Verify -> Pentest 전체 흐름을 미니 프로젝트에 대해 end-to-end 실행
  - 기존 자산 활용: `knowledge-base/engagements/` 의 실 진단 결과를 golden output으로 변환
- **Regression Suite**: 스킬 변경 시 이전 engagement들에 대해 자동 재실행, diff 생성
  - `patterns/known_findings.yaml` (현재 미구현 상태)을 regression baseline으로 활용

### 기존 자산 활용

- `knowledge-base/engagements/` — 실 진단 산출물을 golden 데이터셋으로 변환
- `skills/ch015/offsec/va/checklists/` — 체크리스트 YAML을 test fixture 입력으로 활용
- `lib/ch015/finding.js`, `lib/ch015/scoring.js` — Finding 구조 파싱, 점수 산출 로직 재사용

---

## 2. Prompt Harness — 스킬/프롬프트 체계적 관리 `[미구현]`

### 목적

스킬과 에이전트 프롬프트를 버전 관리하고, 변경의 영향을 추적하며, A/B 비교를 가능하게 한다.

### 주요 모듈

- **Skill Registry**: 모든 스킬의 메타데이터(버전, 의존성, 변경 이력)를 중앙 관리
  - 현재 스킬 17개 (common 2 + VA 11 + Pentest 1 + RedTeam 1 + Verify 1 + agent 5)
  - 각 스킬의 Phase 구조, 입출력 계약(Input/Output schema)을 명세화
- **Version Control**: 스킬 변경 시 시맨틱 버전 태깅
  - `skills/{path}/CHANGELOG.md` 자동 생성
  - 변경 유형 분류: 방법론 변경 (major), 분석 범위 추가 (minor), 문구 수정 (patch)
- **A/B Test Config**: 동일 입력에 두 버전의 스킬을 병렬 실행하여 결과 비교
  - Eval Harness의 Scorer와 연동하여 정량 비교
  - 기존 `ch015.config.json` 확장: `harness.ab_test` 섹션 추가
- **Dependency Graph**: 스킬 간 의존성 시각화
  - `compensating-control.md` ← VA, Pentest, Verify 3개 스킬이 참조
  - `recon.md` ← VA, Pentest, Red Team 3개 스킬이 참조
  - 변경 시 영향 범위 자동 산출

### 기존 자산 활용

- `ch015.config.json` — 조직/서비스/스킬 매핑 메타데이터
- `commands/` — 커맨드별 스킬 바인딩 정보

---

## 3. Execution Harness — 파이프라인 자동화/반복 실행 `[구현 완료]`

### 목적

진단 파이프라인을 프로그래밍 가능한 단위로 분해하여, 배치 실행, 반복 실행, 조건부 실행을 지원한다.

### 주요 모듈

- **Pipeline Runner**: 커맨드를 머신이 호출 가능한 형태로 래핑
  - 현재: `commands/*.md` 는 IDE/에이전트용 프롬프트 스펙
  - 목표: JSON 입력 → 구조화된 JSON 출력 → exit code 반환
  - 입력 스키마: `{ target, url?, level?, mode, skills[] }`
  - 출력 스키마: `{ findings[], score, engagement_id }`
- **Batch Executor**: 복수 프로젝트에 대해 동일 파이프라인을 순차/병렬 실행
  - 포트폴리오 단위 진단: 하위 프로젝트 일괄 처리
  - 실행 결과를 `knowledge-base/engagements/` 에 자동 저장
- **State Manager**: 장시간 실행의 중단/재개 지원
  - 각 Phase 완료 시 체크포인트 저장
  - 기존 `ch015.config.json`의 `statusFile: "docs/.ch015-status.json"` 확장
  - Phase 간 핸드오프 데이터를 영속화
- **Hook System 확장**: 기존 `hooks/` 인프라 활용
  - `hooks.json` 에 정의된 session-start, user-prompt, on-stop 훅을 하네스 이벤트로 확장
  - pre-phase, post-phase, on-finding, on-error 훅 추가

### 기존 자산 활용

- `hooks/hooks.json` — 세션/프롬프트/중단 훅 패턴
- `lib/ch015/config.js` — 설정 로드 로직
- `install.sh` — CLI 설치 패턴 참조

---

## 4. Eval Harness — 진단 결과 정량 평가 `[구현 완료]`

### 목적

진단 결과의 정확도(FP율, 커버리지, 심각도 정확도)를 정량 측정하여, 시스템 개선의 효과를 수치로 추적한다.

### 주요 모듈

- **Dataset Manager**: 평가용 데이터셋 관리
  - **Synthetic Dataset**: 의도적으로 취약점을 삽입한 코드 샘플 (Ground Truth 명확)
  - **Real-world Corpus**: 기존 engagement 결과에서 수작업 라벨링한 데이터 (TP/FP 태깅)
  - **Adversarial Set**: 엣지 케이스, 보상 제어가 있는 케이스, 다중 레이어 방어 케이스
- **Scorer**: Finding 단위 정량 평가
  - **Finding-level Metrics**:
    - Precision: TP / (TP + FP) — 오탐율
    - Recall: TP / (TP + FN) — 누락율
    - Severity Accuracy: 심각도 판정의 정확도
  - **Engagement-level Metrics**:
    - Score Delta: Security Score 기대값 대비 오차
    - Coverage: 8대 차원별 분석 완료율
    - Verification Rate: Unverifiable 항목 중 후속 검증 완료 비율
- **Comparator**: 두 실행 결과를 Finding 단위로 diff
  - A/B 테스트 결과 비교
  - 버전 간 회귀 감지
- **Dashboard**: 메트릭 시계열 추적
  - Engagement별 Precision/Recall 추이
  - 스킬 버전별 성능 비교
  - 현재 `knowledge-base/patterns/` 경로를 활용하여 메트릭 데이터 저장

### 기존 자산 활용

- `knowledge-base/engagements/` — 기존 진단 결과를 초기 데이터셋으로 변환
- `lib/ch015/scoring.js` — 점수 산출 로직 재사용
- `lib/ch015/finding.js` — Finding 구조 파싱

---

## 데이터 흐름

```mermaid
flowchart LR
  subgraph inputs [Input Layer]
    TargetCode["Target Code"]
    Fixtures["Test Fixtures"]
    EvalDataset["Eval Dataset"]
  end

  subgraph execution [Execution Layer]
    PipelineRunner["Pipeline Runner"]
    BatchExecutor["Batch Executor"]
  end

  subgraph output [Output Layer]
    Findings["Findings"]
    EngagementData["Engagement Data"]
  end

  subgraph evaluation [Evaluation Layer]
    TestRunner["Test Runner"]
    EvalScorer["Eval Scorer"]
    Comparator["Comparator"]
  end

  subgraph feedback [Feedback Layer]
    Dashboard["Dashboard"]
    Regression["Regression Alert"]
    ABReport["A/B Report"]
  end

  TargetCode --> PipelineRunner
  Fixtures --> TestRunner
  EvalDataset --> EvalScorer
  PipelineRunner --> Findings
  BatchExecutor --> EngagementData
  Findings --> TestRunner
  Findings --> EvalScorer
  EngagementData --> Comparator
  TestRunner --> Regression
  EvalScorer --> Dashboard
  Comparator --> ABReport
```

---

## 디렉토리 구조 (안)

```
ch015/
├── harness/                          # 하네스 루트
│   ├── config.yaml                   # 하네스 전역 설정
│   ├── test/                         # Test Harness
│   │   ├── fixtures/                 # 스킬별 테스트 픽스처
│   │   │   ├── va/{case}.input.md
│   │   │   ├── va/{case}.expected.yaml
│   │   │   ├── pentest/...
│   │   │   └── redteam/...
│   │   ├── integration/              # 파이프라인 통합 테스트
│   │   └── regression/               # 회귀 테스트 baseline
│   ├── prompt/                       # Prompt Harness
│   │   ├── registry.yaml             # 스킬 레지스트리 (버전, 의존성)
│   │   ├── changelog/                # 스킬별 변경 이력
│   │   └── ab-config.yaml            # A/B 테스트 설정
│   ├── exec/                         # Execution Harness
│   │   ├── runner.js                 # Pipeline Runner
│   │   ├── batch.yaml                # 배치 실행 정의
│   │   └── checkpoints/              # 실행 체크포인트
│   └── eval/                         # Eval Harness
│       ├── datasets/                 # 평가 데이터셋
│       │   ├── synthetic/            # 합성 데이터 (삽입된 취약점)
│       │   ├── labeled/              # 라벨링된 실 데이터
│       │   └── adversarial/          # 엣지 케이스
│       ├── scorer.js                 # 평가 로직
│       ├── comparator.js             # 결과 비교
│       └── reports/                  # 평가 보고서
```

---

## 우선순위

- **P0**: Eval Harness (Dataset + Scorer) — 현재 "개선했는가"를 측정할 수단이 없음. 측정이 가장 먼저.
- **P1**: Test Harness (Fixtures + Regression) — 스킬 변경 시 회귀 방지. Eval의 데이터셋 공유.
- **P2**: Prompt Harness (Registry + Version) — 스킬이 17개+로 복잡해지면서 변경 추적 필요.
- **P3**: Execution Harness (Runner + Batch) — 수동 실행으로도 동작하므로 자동화는 후순위.
