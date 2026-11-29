> 로드 시점: Phase 4 및 점수 재계산/이행점검. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase 4: 보안 점수 산출

```yaml
진입_조건:
  Self_Verify_Gate: |
    Phase 4 진입 전 모든 CRITICAL/HIGH Finding에 Self-Verify 결과가 있어야 한다.
    Self-Verify 결과가 없는 CRITICAL/HIGH Finding은 점수에 반영하지 않고
    Phase 3.5를 해당 Finding에 대해 재실행한다.
    MEDIUM/LOW는 Self-Verify 권장이나 필수 아님.
  필수_필드:
    - "reachability: 도달_가능 | 조건부_도달 | 도달_불가"
    - "classification: Confirmed_Vulnerability | Structural_Weakness"
    - "impact_proof_gate: PASS | FAIL"
    - "compensating_control: Effective_Complete | Effective_Narrow | Partial | Ineffective | Unverifiable | N/A"

Excluded_Categories: |
  ch015.config.json의 excludeCategories 설정을 확인한다.
  
  ⚠️ Anti-Confirmation-Bias 원칙:
  제외 카테고리는 "보고서 출력 필터"이지 "분석 범위 축소"가 아니다.
  모든 차원을 동일한 깊이로 분석한 후, 보고서 작성 단계(Phase 5)에서만
  해당 카테고리의 순수 Finding을 별도 섹션으로 분리한다.
  분석 중에는 제외 카테고리를 인지하지 않는다.
  제외된 후보도 삭제하지 않고 Raw Findings Ledger에 final_status=EXCLUDED
  또는 BACKLOG로 보존하며, 최종 보고서의 Excluded Candidates 섹션에
  건수와 제외 사유를 공시한다.

  - dos: true
    적용 시점: Phase 5(보고서 작성) — 분석 중 아님
    동작: A8 차원 분석 결과 중 순수 DoS Finding만 "제외된 항목" 섹션으로 이동.
    ⚠️ 복합 목적 Finding은 제외하지 않음:
      - Rate limiter 우회가 brute-force/credential stuffing의 전제 조건인 경우 → A1로 유지
      - 리소스 고갈이 서비스 장애를 유발하고, 장애 복구 경로에 보안 결함이 있는 경우 → 해당 차원으로 유지
      - 큐/채널 오버플로우가 비즈니스 로직 조작(강제 취소 등)을 가능하게 하는 경우 → BL로 유지
    판단 기준: "이 Finding이 제거되면 다른 공격 체인이 성립 불가능한가?"
      → 예 → 제외하지 않음 (공격 체인 구성 요소)
      → 아니오 → 순수 DoS → 제외 대상

  - internalTls: true
    적용 시점: Phase 5(보고서 작성) — 분석 중 아님
    동작: 내부 서비스 간 TLS 미적용 Finding만 "제외된 항목" 섹션으로 이동.
    ⚠️ 분석 깊이 유지 의무:
      내부 통신 코드(AMQP 연결, gRPC 서버, Redis 클라이언트)를 분석할 때
      TLS 제외 여부와 무관하게 아래를 반드시 확인한다:
      - 인증 메커니즘 (메시지 서명, 토큰 검증, mTLS, API 키)
      - 메시지 무결성 (HMAC, 스키마 검증)
      - 접근 제어 (브로커 ACL, 서비스별 credential)
      이것들은 TLS와 동일 코드 영역에 위치하므로,
      "TLS 제외"를 이유로 해당 코드 영역의 분석을 축소하면 안 된다.
    제외 대상이 아닌 것:
      - 인증 부재 → 암호화와 인증은 별개. 인증 Finding 반드시 유지.
      - 외부 통신 TLS 미적용 (인터넷 경유) → 외부 통신은 TLS 필수.
      - 민감 데이터(개인키, 니모닉) 평문 전송 → CRITICAL이면 제외 대상 아님.

  - configMistake: true
    적용 시점: Phase 5(보고서 작성) — 분석 중 아님
    동작: "설정 실수로 인한 잠재적 취약점"을 INFO로 분류한다.
    
    대상 판별 기준:
    1. 현재 안전한 설정이 적용되어 있으나
    2. 설정을 변경하면 취약해질 수 있는 항목
    
    대표 유형:
      - dev/mock 모드 플래그 (UseMock, DevMode, SKIP_VALIDATION 등)
        → 현재 OFF이면 INFO. 현재 ON이면 원래 심각도 유지.
      - 비활성화 가능한 보안 기능 (reorg detection disable, swagger enable 등)
        → 현재 비활성이면 INFO.
      - 디버그/테스트 전용 코드 경로 (AllowWalletFallback 등)
        → 현재 비활성이면 INFO. 코드 자체 삭제를 권고.
      - 커밋된 개발용 config 파일의 테스트 크레덴셜
        → 프로덕션에서 Vault 등으로 대체 확인 시 INFO.

    INFO 분류 시 보고서 기재:
      - "INFO (Configuration Risk)" 태그
      - 취약해지는 조건 명시: "UseMock=true 설정 시 전체 인증 우회"
      - 권고: startup assertion 추가, 코드 경로 제거, build tag 분리

    ⚠️ INFO 분류 금지 조건 (Guard Clauses):
      configMistake를 INFO로 분류하기 전에 아래를 반드시 확인한다.
      하나라도 해당하면 원래 심각도를 유지한다:
      
      1_External_Activation_Path: |
        설정 값이 외부 입력으로 변경 가능한 경우:
        - 환경 변수로 설정되며 배포 파이프라인 외부에서 주입 가능한 경우
        - API 파라미터/쿼리스트링으로 동적 전환 가능한 경우 (예: ?debug=true)
        - 설정 파일이 runtime에 재로드되는 경우 (hot-reload, config watch)
        - Feature flag 서비스로 원격 토글 가능한 경우
        → 원래 심각도 유지. "외부 활성화 경로 존재" 태그 추가.
      
      2_Config_Bomb_Pattern: |
        단일 설정 변경이 보안 메커니즘을 전면 무력화하는 경우:
        - UseMock=true → 전체 인증 우회
        - SKIP_VALIDATION=true → 전체 입력 검증 우회  
        - DEBUG_MODE=true → 에러 스택트레이스 + 내부 상태 노출
        → 원래 심각도 유지. startup assertion 추가를 CRITICAL 권고.
      
      3_No_Startup_Guard: |
        프로덕션 환경에서 위험 설정이 활성화되었을 때
        앱이 시작을 거부하는 guard가 없는 경우:
        - process.env.NODE_ENV !== 'production' 검사 없이 mock 사용
        - 컴파일 타임 분리(build tag, dead code elimination) 없이 코드 존재
        → 원래 심각도 유지 또는 최대 1단계만 하향 (INFO 금지).
      
      판정_순서:
        1. Guard Clause 3개 확인
        2. 모두 해당 없음 → INFO 분류 허용
        3. 1개 이상 해당 → 원래 심각도 유지, guard clause 위반 사유 기록

    ⚠️ INFO로 분류되지 않는 것:
      - 현재 활성 상태인 안전하지 않은 설정 → 원래 심각도 유지
      - 설정과 무관하게 존재하는 코드 레벨 취약점 → 원래 심각도 유지
      - 설정 변경 없이 악용 가능한 항목 → 원래 심각도 유지

산출_공식:
  Security_Score: "100 - (CRITICAL × 25 + HIGH × 10 + MEDIUM × 3 + LOW × 1)"
  note: "excludeCategories에 해당하는 Finding은 산출에서 제외"

  Strict_Formula_Enforcement: |
    ⚠️ 이 공식은 유일한 점수 산출 방법이다. 아래 행위를 금지한다:

    금지:
      - "보상 제어", "프로토타입 감안", "맥락 조정" 등을 이유로 공식 외 가산/감산 적용
      - Self-Verify 결과를 점수에 직접 반영 (Self-Verify는 심각도를 조정하고, 조정된 심각도가 공식에 들어감)
      - "체감 점수"와 "공식 점수"를 병기하거나 공식 점수를 override

    허용되는 점수 변동 경로:
      1. Self-Verify Step 1~2에서 심각도 변경 (예: HIGH → MEDIUM) → 변경된 심각도로 공식 재산출
      2. Step 1.8 Impact Gate에서 Structural_Weakness 분류 → INFO로 재분류 → 공식에서 자동 제외
      3. Evidence Verification(Phase 4.5)에서 Finding 강등 → 변경된 심각도로 공식 재산출

    검증: |
      보고서의 점수가 Finding 목록과 일치하는지 역산 검증한다.
      CRITICAL 수 × 25 + HIGH 수 × 10 + MEDIUM 수 × 3 + LOW 수 × 1 = 감점 총합
      100 - 감점 총합 = 보고서 Security Score
      불일치 시 보고서 발행 금지.
  Structural_Weakness_제외: |
    Classification = Structural_Weakness인 Finding은 Security Score 산출에서 제외한다.
    INFO로 재분류되므로 가중치 0이 자동 적용된다.
    보고서의 Structural Weakness 섹션에 원래 심각도를 별도 기록한다.
  Pass_조건:
    설명: |
      단일 점수만으로 합격 판정하면 리스크 프로파일 차이를 놓친다.
      아래 복합 조건을 모두 충족해야 PASS:
      (기준값 정본: ch015.config.json scoring.securityScore — 아래 수치는 가독성용 병기)
    기본:
      - "Score ≥ 85"
      - "CRITICAL = 0건"
      - "HIGH ≤ 2건"
      - "CVSS ≥ 9.0 Finding = 0건"
    강화_regulated:
      - "위 기본 조건 전부"
      - "Unverified 증거 비율 < 10% (분모=검증 대상 증거. PENDING_PENTEST/PENDING_EXTERNAL로 라우팅된 정당한 이연 Finding의 증거는 분자·분모 양쪽에서 제외한다 — 정직하게 미검증인 Finding을 후보로 추가·유지해도 게이트가 악화되지 않아야 하며, 이 지표는 '누락 유인'이 아니라 '검증 커버리지'를 측정한다)"
      - "모든 CRITICAL/HIGH에 CVSS 점수 기록"
    
  CVSS_보조_지표:
    설명: |
      Primary Score는 빠른 트렌드 비교용이다.
      CRITICAL/HIGH Finding에 CVSS 3.1 벡터를 보조 기록하여
      리스크 프로파일을 정밀하게 전달한다.
    적용_범위: "CRITICAL + HIGH Finding (필수). MEDIUM/LOW (선택)"
    절차:
      - "Attack Vector, Attack Complexity, Privileges Required, User Interaction 판정"
      - "Confidentiality/Integrity/Availability Impact 판정"
      - "CVSS 점수를 Finding Metadata에 기록"
    보고서_표기: |
      Finding Metadata에 병기:
      CVSS_v3_1: "8.1 (AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N)"
  등급:
    - "A: 95-100 (우수)"
    - "B: 85-94 (양호)"
    - "C: 70-84 (보통)"
    - "D: 50-69 (취약)"
    - "F: 0-49 (위험)"

  Business_Impact_Score:
    설명: |
      Primary Score는 기술적 심각도 기반이다.
      자산 가치를 반영한 비즈니스 영향 보조 지표를 산출하여
      CISO의 비즈니스 리스크 판단에 구조적 입력을 제공한다.
    산출: |
      각 Finding의 심각도 점수에 자산 가치 가중치를 적용:
      가중치: CROWN_JEWEL × 2.0, HIGH × 1.5, MEDIUM × 1.0, LOW × 0.5
      Business_Impact = Σ (심각도_점수 × 자산_가중치)
    용도: |
      - CISO Executive Summary에 Primary Score와 병기
      - 수정 우선순위 로드맵에서 자산 가치 반영
      - 동일 심각도 Finding 간 우선순위 차별화
    주의: |
      ⚠️ Business Impact Score는 분석 깊이를 조절하지 않는다.
      모든 차원은 자산 가치와 무관하게 동일한 깊이로 분석한다.
      이 점수는 오직 보고서 출력과 우선순위 결정에만 사용된다.
```

---

