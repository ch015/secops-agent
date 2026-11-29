> 로드 시점: 첫 Finding 기록 전 및 Phase 5 보고서/수정 가이드. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Root Cause Classification (근본 원인 분류)

```yaml
Root_Cause_Types:
  ARCHITECTURE:
    description: "인프라 아키텍처 설계 자체의 문제"
    examples: "네트워크 격리 설계 미비, Zero Trust 미적용"

  CONFIGURATION:
    description: "설정 누락 또는 과도한 설정"
    examples: "Security Group 과도 허용, RBAC 미설정"

  CODE:
    description: "IaC/CI 코드의 보안 결함"
    examples: "Terraform에 하드코딩 시크릿, Dockerfile root 사용"

  PROCESS:
    description: "인프라 운영 프로세스 부재"
    examples: "시크릿 로테이션 미수행, 설정 변경 리뷰 미실시"
```


## Finding Structure (6-step 영향도 분석)

모든 발견 사항은 6-step 구조를 따릅니다.

> **ID 명명 규칙**: `knowledge-base/conventions/finding-id-naming.md` 참조 (AS{N}-{NNN} Red Team 전용 + 통합 규칙)

```yaml
Finding_Structure:
  F-XXX: "[인프라 이슈 이름]"

  Metadata:
    Attack_Surface: "AS1~AS5"
    MITRE_Tactic: "TA0001~TA0040"
    Severity: "CRITICAL / HIGH / MEDIUM / LOW"
    Feasibility: "HIGH / MEDIUM / LOW / THEORETICAL"
    Location: "파일, 설정"
    Root_Cause: "ARCHITECTURE / CONFIGURATION / CODE / PROCESS"
    Reference:
      CWE: "CWE-NNN (필수 — 가장 정확한 CWE ID. 복수 해당 시 쉼표 구분)"
      MITRE_ATT&CK: "TXXXX (필수 — Tactic + Technique ID)"
      OWASP_Top10: "A01~A10 (해당 시)"
      Note: "CWE/MITRE는 보고서 완전성을 위한 필수 매핑"

  Structural_Issue_Description: "구조적 원인 설명"
  Evidence: "설정 파일 참조"
  Kill_Chain_Impact: "이 발견이 Kill Chain에서 차지하는 위치"

  Fix_Recommendation_and_Impact_Analysis:
    1_Change_Target: "수정 대상 설정과 방향"
    2_Reference_Tracing: "이 설정에 의존하는 모든 서비스/컴포넌트"
    3_Impact_Scope: "직접/간접 영향"
    4_Side_Effect_Risks: "설정 변경으로 서비스 중단 위험"
    5_Co_Requisite_Changes: "동시 변경 항목 (네트워크/IAM/시크릿)"
    6_Post_Fix_Verification: "설정 변경 후 검증 항목"
```

---

