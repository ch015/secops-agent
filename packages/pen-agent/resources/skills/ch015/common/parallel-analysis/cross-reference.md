> 로드 시점: Phase 2, Unit 간 모순/신뢰 가정 교차 검증. [진입점](../parallel-analysis.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 2: 교차 검증 (Cross-Reference Analysis)

모든 독립 세션 완료 후, 결과 **파일**을 읽어 교차 분석합니다.

```yaml
Cross_Reference:
  실행_주체: "OffSec Lead가 직접 수행 (에이전트 위임 아님)"
  입력_방식: |
    OffSec Lead는 각 Unit Agent가 저장한 파일을 Read 도구로 읽는다.
    교차 검증에 필요한 섹션만 선택적으로 읽어 컨텍스트를 절약한다:
    - 신뢰 가정 검증: {unit_id}_trust_assumptions.yaml (전체)
    - Finding 상관: {unit_id}_finding_summary.yaml (전체)
    - 증거 확인 필요 시: {unit_id}_va_result.md (해당 Finding 섹션만)
  입력: "모든 Unit의 보고서 + 신뢰 가정 목록"

  Step_1_Trust_Verification:
    설명: |
      각 Unit의 신뢰 가정(TA)을 대상 Unit의 실제 분석 결과와 대조한다.
      이것이 교차 검증의 핵심이다.

    검증_프로세스:
      각_TA에_대해:
        1_대상_Unit_확인: "TA의 target_unit이 분석되었는가?"
        2_증거_탐색: |
          대상 Unit의 Finding과 Healthy Pattern에서
          TA의 claim을 뒷받침하거나 반박하는 증거를 찾는다.
        3_판정:
          VERIFIED: |
            대상 Unit에서 claim이 코드 증거로 확인됨.
            → 가정에 의존하는 Finding의 심각도 유지 또는 하향 검토
          CONTRADICTED: |
            대상 Unit에서 claim이 거짓으로 확인됨.
            → impact_if_false에 따라 관련 Finding 심각도 조정
            → 신규 Cross-Boundary Finding 생성
          UNVERIFIED: |
            대상 Unit에서 해당 코드가 없거나 확인 불가.
            → 가정을 "미검증 신뢰"로 기록, 보수적 판정 유지
          NOT_ANALYZED: |
            대상 Unit이 분석 범위에 포함되지 않음.
            → 운영 환경 확인 필요로 기록

    출력:
      trust_verification_matrix: |
        ┌────────────┬──────────────┬──────────────┬──────────────┐
        │ TA ID      │ Claim        │ 대상 Unit    │ 판정         │
        ├────────────┼──────────────┼──────────────┼──────────────┤
        │ TA-U1-001  │ 서버 입력검증 │ U2 (backend) │ CONTRADICTED │
        │ TA-U1-002  │ CORS 설정    │ U3 (infra)   │ VERIFIED     │
        │ TA-U2-001  │ 인증 헤더    │ U1 (frontend)│ VERIFIED     │
        │ TA-U2-002  │ WAF 차단     │ U3 (infra)   │ UNVERIFIED   │
        └────────────┴──────────────┴──────────────┴──────────────┘

  Step_1_5_Implicit_Trust_Detection:
    설명: |
      명시적 Trust_Assumption에 기록되지 않은 "암묵적 신뢰"를 탐색한다.
      이것은 확증편향의 핵심 사각지대이다:
      에이전트가 가정을 의식하지 못하면 Trust_Assumption에 기록하지 않고,
      기록되지 않은 가정은 교차 검증에서 빠진다.

    입력: |
      Tier 0의 shared_data_map (00_scan_manifest.yaml 또는 00_api_inventory.yaml)
      각 Unit의 Finding 목록

    탐색_프로세스:
      공유_데이터_검증_갭: |
        shared_data_map의 각 공유 리소스(DB 테이블, 큐 토픽)에 대해:
        1. Writer Unit의 분석 결과에서 "쓰기 전 검증" Finding이 있는지 확인
        2. Reader Unit의 분석 결과에서 "읽기 후 검증" Finding이 있는지 확인
        3. 양쪽 모두 검증 관련 Finding이 없으면
           → "양쪽 모두 안전하다"이거나 "양쪽 모두 놓쳤다"
           → 해당 리소스의 Write/Read 코드를 직접 Read하여 확인
        4. Writer가 외부 데이터를 무검증으로 쓰고 Reader가 DB를 신뢰하면
           → Cross-Boundary Finding (CB-XXX) 생성

      서비스간_인증_전파: |
        gRPC/HTTP 호출 관계에서:
        1. 호출 측이 인증 컨텍스트를 전달하는지 확인
        2. 수신 측이 인증 컨텍스트를 검증하는지 확인
        3. 어느 쪽도 Finding에 이 관계를 언급하지 않으면
           → 인증 전파가 양쪽 모두에게 "당연한 것"으로 간주된 것
           → 실제 코드를 Read하여 인증 전파 여부 확인

      에러_전파_경로: |
        서비스 A의 에러 응답이 서비스 B를 통해 최종 사용자에게 노출되는 경로.
        각 Unit이 독립적으로 "내 에러 처리는 안전하다"고 판단해도
        체인 전체에서는 내부 정보 유출이 가능.

    출력: |
      implicit_trust_findings:
        - id: "IT-{NNN}"
          resource: "공유 리소스/통신 경계"
          units: ["writer_unit", "reader_unit"]
          gap: "검증 갭 설명"
          severity: "추정 심각도"

  Step_2_Finding_Correlation:
    설명: |
      독립 세션에서 같은 근본 원인을 가리키는 Finding을 식별한다.
      동일 이슈가 여러 Unit에서 발견되면 시스템적 문제로 승격한다.

    탐색_항목:
      동일_패턴_반복: |
        Finding의 root_cause, dimension, 코드 패턴이 유사한 것을 그룹화한다.
        3개 이상 Unit에서 동일 패턴 → "Systemic Issue"로 태그.
      공유_라이브러리_전파: |
        shared_lib Unit의 Finding이 이를 사용하는 모든 Unit에 전파되는지 확인.
      일관성_검증: |
        유사 코드에 대해 Unit마다 심각도가 다르면 플래그.
        동일 판단 기준이 적용되었는지 검토.

  Step_3_Gap_Detection:
    설명: |
      어떤 Unit도 개별로는 발견할 수 없는
      컴포넌트 간 취약점을 능동적으로 탐색한다.

    탐색_질문:
      신뢰_경계_무방비: |
        "Unit 간 통신 경계에서 양쪽 모두 검증을 생략하는 곳이 있는가?"
        Frontend가 "서버가 검증"이라 하고 Backend가 "클라이언트가 검증"이라 하면
        실제로 아무도 검증하지 않는 구간이 존재한다.
      인증_전파_단절: |
        "인증 컨텍스트가 컴포넌트 체인을 따라 올바르게 전파되는가?"
        API Gateway → Backend → Worker → DB 체인에서
        인증이 중간에 소실되는 구간을 찾는다.
      데이터_분류_불일치: |
        "같은 데이터를 Unit마다 다른 민감도로 취급하는가?"
        Frontend는 PII를 마스킹하지만 Backend 로그에 평문 기록 등.
      에러_전파_정보_유출: |
        "한 Unit의 상세 에러가 다른 Unit을 통해 사용자에게 노출되는가?"
        Backend 스택 트레이스 → API 응답 → Frontend 에러 화면.

  Step_4_Severity_Reassessment:
    설명: |
      교차 검증 결과를 반영하여 심각도를 재조정한다.

    조정_규칙:
      신뢰_가정_CONTRADICTED: |
        가정이 거짓으로 확인된 경우:
        - impact_if_false에 명시된 대로 관련 Finding 심각도 조정
        - 신규 Cross-Boundary Finding 생성 (CB-XXX 접두사)
      신뢰_가정_VERIFIED: |
        가정이 검증된 경우:
        - 보상 제어로 인정하여 심각도 하향 검토 가능
        - 단, compensating-control.md 4단계 프로토콜 준수
      양쪽_미검증: |
        양쪽 Unit 모두 검증하지 않는 경계 발견 시:
        - 신규 Cross-Boundary Finding 생성
        - 기본 심각도: HIGH (검증 공백)
      패턴_반복_승격: |
        3+ Unit에서 동일 패턴 → Systemic Issue 태그
        - root_cause를 ARCHITECTURE 또는 PROCESS로 분류
        - 개별 수정이 아닌 공통 솔루션 권고
```

---

