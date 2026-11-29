> 로드 시점: 첫 후보 기록 전 및 수정 가이드/이행점검/보고서 작성. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

### Root Cause Classification (근본 원인 분류)

```yaml
Root_Cause_Types:
  ARCHITECTURE:
    description: "시스템 설계 자체의 문제 — 코드 변경만으로 해결 불가"
    examples: |
      - 인메모리 Rate Limit + Serverless 배포
      - 이중 인증 경로 (미들웨어 + 핸들러 중복, 둘 다 불완전)

  CONFIGURATION:
    description: "기능은 지원되나 설정 누락 — 설정 추가로 해결"
    examples: |
      - CSP 헤더 미설정
      - CORS 와일드카드
      - 보안 규칙 비활성화

  CODE:
    description: "로직 오류 또는 검증 누락 — 코드 수정으로 해결"
    examples: |
      - 인증 호출 누락
      - 에러 메시지 직접 반환
      - 소유권 미검증 쿼리

  PROCESS:
    description: "개발 프로세스/가이드라인 부재로 반복 발생하는 이슈"
    examples: |
      - 새 API 생성 시 인증 체크리스트 없음
      - 코드 리뷰에 보안 항목 없음
      - 마이그레이션 리뷰에 보안 설정 변경 확인 없음
```

### Finding Structure (모든 발견 사항에 필수)

모든 발견 사항은 아래 구조를 따릅니다. **모든 Finding은 6-step 영향도 분석을 마크다운으로 전개해야 하며, 테이블 형식 요약이나 단일 행 "개선 제안"으로 대체하는 것은 금지됩니다.**

> **ID 명명 규칙**: `knowledge-base/conventions/finding-id-naming.md` 참조 (F-/F-API-/F-S/V-/CAS-/AC-/AS{N}- 통합 규칙)

```yaml
Finding_Structure:
  F-XXX: "[아키텍처 이슈 이름]"

  Metadata:
    Architecture_Dimension: "A1~A8"
    Severity: "CRITICAL / HIGH / MEDIUM / LOW"
    Preconditions: |
      악용에 필요한 전제조건을 열거한다. 없으면 "None".
      예: "MITM 위치 확보", "개발자가 커스텀 로거 주입",
          "사용자가 악성 링크 클릭", "물리적 기기 접근" 등.
      심각도는 전제조건을 포함하여 종합적으로 판단한다.
      (기계적 심각도 조정 금지 — 영향 범위와 전제조건 난이도를 함께 고려)
    Location: "파일, 함수, 설정"
    Root_Cause: "ARCHITECTURE / CONFIGURATION / CODE / PROCESS"
    Asset_Value: "CROWN_JEWEL | HIGH | MEDIUM | LOW (Phase 0 Asset Register 기반, 관련 자산의 가치 등급)"
    Classification: "Confirmed_Vulnerability | Structural_Weakness"
    Original_Severity: "Step 1.8에서 Structural_Weakness로 재분류 시 원래 심각도 보존 (예: HIGH → INFO 시 Original_Severity: HIGH)"
    Affected_Instances:
      - type: "route | function | file | asset | flow | config"
        target: "영향받는 구체적 대상"
        evidence: "file:line 또는 live evidence"
        exploitability: "confirmed | likely | unverified | blocked | not_applicable"
    Impact_Proof:
      What: "영향받는 구체적 자산/데이터/기능"
      So_What: "구체적 공격 결과 시나리오"
      How: "외부 입력 → 취약 코드 도달 경로"
      Gate_Result: "PASS | FAIL (실패 시 어떤 증명이 실패했는지 명시)"
      Failed_Proofs: "실패한 증명 목록 (예: ['So_What', 'How']). PASS 시 빈 배열."
    Reference:
      CWE: "CWE-NNN (필수 — 가장 정확한 CWE ID. 복수 해당 시 쉼표 구분)"
      OWASP_Top10: "A01~A10 (필수 — 해당 없으면 'N/A')"
      OWASP_API_Top10: "API1~API10 (API 도메인 활성 시 필수, 그 외 선택)"
      Note: "CWE/OWASP는 분석의 조직 원리가 아닌 보고서 완전성을 위한 필수 매핑"

  Structural_Issue_Description: |
    이 이슈가 왜 구조적인지, 어떤 아키텍처 결정이 이를 만들었는지 설명.
    단순히 "취약점이 있다"가 아니라 "이런 설계로 인해 이런 문제가 발생"

  Evidence: |
    구체적 코드 참조 (file:line)
    추측 금지 — 코드에서 확인된 것만 보고

    [판단 기준]
    위험 판단과 안전 판단에 동일한 증거 기준을 적용한다.
    - "위험하다"는 결론 → 코드 증거 필수 (기존과 동일)
    - "안전하다"는 결론 → 코드 증거 역시 필수
      프레임워크/라이브러리의 보안 동작을 가정하지 않는다.
      해당 동작이 프로젝트 코드에서 실제로 적용/설정되는지 확인한다.
      확인 불가능한 경우 Unverified로 보고하고
      미적용 시 영향을 함께 기술한다.

    [도달 가능성 (Reachability)]
    취약 코드가 실제 실행 경로에서 도달 가능한지 검증한다.
    - 함수/메서드: 호출자(caller)를 코드 전체에서 검색하고
      호출 경로(call chain)를 기록한다.
      호출자 0건이면 "현재 탐색에서 호출자 미관찰"로 기록한다.
      외부 API·프레임워크 등록·동적 호출을 확인하기 전 Dead Code로 판정하지 않는다.
    - 상태 설정: 미검증 입력에서 설정되는 내부 상태 변수를
      식별하고, 각 변수의 다운스트림 사용처(UI 표시, 보안 게이트,
      API 파라미터, 트랜잭션 등)를 추적하여 실제 영향 범위를 기록한다.
    - 보상 제어: common/compensating-control.md 프로토콜을 실행한다.
      (4단계: 레이어 순회 → 후보 식별 → 유효성 검증 → 기록)

    [증거 분류]
    모든 증거를 아래 중 하나로 명시한다:
    - Observed: 프로젝트 코드에서 직접 확인 (file:line)
    - Unverified: 라이브러리/프레임워크 기본값에 의존,
                  프로젝트 코드에서 확인 불가

  Fix_Recommendation_and_Impact_Analysis:
    1_Change_Target:
      description: "수정할 파일, 함수, 설정과 구체적 방향"

    2_Reference_Tracing:
      description: "변경 대상의 모든 호출/참조 지점 추적"
      trace_targets:
        - "callers: 이 함수를 호출하는 모든 함수/컴포넌트"
        - "importers: 이 모듈을 import하는 모든 파일"
        - "API clients: 이 엔드포인트를 호출하는 프론트엔드 코드"
        - "DB dependencies: 이 테이블/함수에 의존하는 트리거, 뷰, 정책"

    3_Impact_Scope:
      Direct_Impact: "변경 대상이 직접 구현하는 기능"
      Indirect_Impact: "변경 대상을 참조하는 다른 기능"

    4_Side_Effect_Risks:
      description: "변경으로 깨질 수 있는 기능 + 시나리오"

    5_Co_Requisite_Changes:
      description: "동시에 수정해야 하는 항목 + 수정 순서 + 마이그레이션 필요 여부"

    6_Post_Fix_Verification:
      description: "보안 점검 + 회귀 테스트 항목"
```
