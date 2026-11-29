> 로드 시점: Phase 1, 허용된 fanout으로 독립 분석. [진입점](../parallel-analysis.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 1: 독립 분석 실행 (Independent Analysis)

각 Unit에 대해 **물리적으로 격리된 Agent 세션**을 실행합니다.

```yaml
Independent_Session:
  격리_구현:
    메커니즘: |
      각 Unit은 Claude Code Agent 도구를 사용하여 독립 세션으로 실행한다.
      반드시 isolation: "worktree" 옵션을 지정하여
      별도 git worktree에서 격리된 컨텍스트로 분석한다.

    Agent_호출_형식: |
      Agent({
        subagent_type: "va-auditor",
        isolation: "worktree",
        prompt: "<Unit 분석 지시 — 아래 공유_허용_정보만 포함>",
        description: "VA Unit {unit_id} 독립 분석"
      })

    병렬_실행: |
      독립적인 Unit Agent들은 단일 메시지에서 동시에 호출하여 병렬 실행한다.
      이것은 실행 순서에 의한 편향을 원천적으로 제거한다.
      Agent 도구는 동일 메시지에서 복수 호출을 허용한다.

    결과_수집: |
      각 Agent는 분석 결과를 engagement 디렉토리에 파일로 저장한다.
      Agent 완료 후 OffSec Lead는 결과 파일을 Read하여 교차 검증에 사용한다.
      Agent의 반환 메시지(컨텍스트 내)는 요약 정보만 포함한다.

  격리_규칙:
    컨텍스트_차단: |
      물리 격리에 의해 자동 보장됨 —
      각 Agent는 자신의 컨텍스트 윈도우만 가지므로
      다른 Unit의 Finding, 보고서, 요약 정보가 존재하지 않는다.
    실행_순서_독립: |
      병렬 Agent 실행으로 보장됨 —
      동일 메시지에서 동시 호출하므로 실행 순서가 결과에 영향 없음.
    공유_허용_정보: |
      각 Agent의 prompt에 동일하게 포함하는 정보:
      - 프로젝트 전체 기술 스택 요약 (언어, 프레임워크)
      - 프로젝트 레벨 (basic/standard/regulated)
      - 공개 API 스펙/인터페이스 정의 (OpenAPI, Proto 등 — 있는 경우)
      주의: API 스펙은 "계약"으로만 제공, 다른 Unit의 구현 상태는 알려주지 않음

  세션별_실행_내용:
    1_Recon: "해당 Unit 범위 내에서 Phase 0 실행 (기술 스택, 도메인, 공격 표면)"
    2_VA: "8차원 아키텍처 분석 — 해당 Unit 코드 범위 한정"
    3_Self_Verify: "Finding별 도달 가능성 + 보상 제어 검증"
    4_Trust_Assumptions: "신뢰 가정 기록 (아래 상세)"
    5_Report: "Unit별 독립 보고서 생성"

  신뢰_가정_기록:
    설명: |
      각 세션은 분석 중 "다른 컴포넌트가 이것을 처리할 것이다"라고
      가정한 모든 항목을 명시적으로 기록한다.
      이 가정들은 Phase 2 교차 검증의 핵심 입력이다.

    Trust_Assumption:
      format:
        id: "TA-{unit_id}-{NNN}"
        direction: "{this_unit} → {target_unit}"
        claim: "가정 내용"
        evidence_basis: "이 가정을 한 근거 (코드 참조)"
        impact_if_false: "가정이 틀렸을 때 영향 (관련 Finding ID)"
        confidence: "HIGH / MEDIUM / LOW"

    대표_가정_유형:
      서버_검증_가정: |
        Frontend: "서버가 입력값을 재검증할 것이다"
        → TA-U1-001: U1→U2, claim: "서버 측 입력 검증 존재",
          impact_if_false: "클라이언트 검증만으로는 F-003 CRITICAL로 승격"

      클라이언트_전송_가정: |
        Backend: "클라이언트가 항상 인증 헤더를 보낼 것이다"
        → TA-U2-001: U2→U1, claim: "클라이언트가 Authorization 헤더 포함",
          impact_if_false: "인증 미들웨어 우회 가능"

      인프라_보호_가정: |
        Backend: "WAF/API Gateway가 악성 요청을 차단할 것이다"
        → TA-U2-002: U2→U3, claim: "WAF 규칙이 SQL Injection 차단",
          impact_if_false: "F-007 보상 제어 Ineffective로 재분류"

      공유_라이브러리_가정: |
        SDK-A: "공유 인증 모듈이 토큰을 안전하게 저장할 것이다"
        → TA-U4-001: U4→shared, claim: "TokenManager가 Keychain 사용",
          impact_if_false: "모든 SDK에서 토큰 유출 위험"

      DB_정책_가정: |
        Backend: "RLS 정책이 테넌트 격리를 보장할 것이다"
        → TA-U2-003: U2→U5, claim: "RLS로 cross-tenant 접근 차단",
          impact_if_false: "F-012 테넌트 격리 우회 가능"

  Unit별_산출물:
    storage_dir: "{engagement_dir} (native-agent init 반환 경로) (전달된 절대 engagement_dir)"
    report: "{unit_id}_va_result.md"
    trust_assumptions: "{unit_id}_trust_assumptions.yaml"
    finding_summary: "{unit_id}_finding_summary.yaml"
    evidence_manifest: "{unit_id}_evidence_manifest.yaml"
    저장_의무: |
      각 Unit Agent는 분석 완료 시 반드시 위 파일들을 storage_dir에 저장한다.
      Agent의 반환 메시지에는 아래만 포함한다 (컨텍스트 절약):
      - security_score: 점수
      - finding_count: {CRITICAL: N, HIGH: N, MEDIUM: N, LOW: N}
      - trust_assumption_count: N건
      - storage_paths: [저장된 파일 경로 목록]
      전체 보고서 내용은 반환 메시지에 포함하지 않는다.

    파일_경합_방지: |
      병렬 Agent가 동일 engagement_dir에 동시에 쓸 때의 경합 조건 방지:
      1. 모든 파일명에 {unit_id} 접두사가 포함되어 파일명 충돌 없음
      2. worktree 격리에서도 engagement_dir은 절대 경로로 지정하여
         모든 Agent가 동일 물리 디렉토리에 쓰도록 한다
         (worktree는 git tracked 파일만 분리하므로,
          .gitignore에 포함된 engagement_dir은 worktree 간 공유됨)
      3. OffSec Lead는 모든 Agent 완료 후에만 결과 파일을 Read하므로
         읽기-쓰기 경합은 발생하지 않음
```

---
