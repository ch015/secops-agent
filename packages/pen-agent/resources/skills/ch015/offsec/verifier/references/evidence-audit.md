> 로드 시점: R1-Unified 증거/taint/응답/라이브 감사. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## Phase R1: Evidence Audit (증거 감사)

모든 Finding과 Healthy 판정의 증거를 **소스코드에서 독립적으로 재검증**합니다.

증거 부족 이의가 있는 후보는 심각도 샘플링과 관계없이 해당 조건을 검토한다. 공격자 자신의 요청에서
관찰한 반영과 다른 사용자가 받는 입력은 구분하고, 요청·세션 간 데이터 유지 범위 및 실제 적용되는
브라우저/프레임워크의 인코딩·변환·접근 정책을 소스와 확인 가능한 설정으로 대조한다.
위험 API의 존재만으로 이 조건들을 확인 완료로 표시하지 않는다. 확인되지 않은 핵심 가정은
`unverified_conditions`와 `next_checks`, 후보 ID가 있는 `evidence_insufficient` 이의에 남긴다.

증거 보완 관찰을 받으면 R0.5 봉인 해제 후 확인·기각 기준을 각각 대조한다. 수집자의 결론을 그대로
복사하지 않고 반증의 적용 범위도 확인한다. [분석 계약 §8](../../../../../docs/analysis-contract.md#8-증거-부족-후속-검토)에
따라 `confirmed/refuted/pending`, 이유, 검토한 `evidence_digest`를 자기 검토 산출물로 반환한다.
결과를 못 얻었거나 소스만으로 판단 불가능하면 pending이다. 서로 다른 검토자 필드 값과 해시는
구조적 연결 검사이며, 실제 독립 세션/봉인 준수는 기존 실행 기록으로 따로 확인한다.

```yaml
R1_Methodology:

  For_Each_Finding:
    1_Verify_Observed_Evidence:
      action: |
        Finding의 Evidence 섹션에서 "Observed" (file:line) 증거를 추출하고,
        해당 파일의 해당 라인을 실제로 열어 확인한다.
      check:
        - "해당 코드가 실제로 존재하는가?"
        - "코드의 의미가 보고서의 해석과 일치하는가?"
        - "코드가 변경되었는가? (보고서 작성 이후)"

    2_Identify_Implicit_Assumptions:
      action: |
        Finding의 구조적 이슈 설명과 공격 체인에서
        명시적 증거 없이 사용된 가정을 식별한다.
      patterns:
        - "~일 것이다" / "~하므로" 형태의 추론
        - 라이브러리/프레임워크 동작에 대한 암묵적 신뢰
        - 다른 보안 메커니즘의 존재/부재에 대한 가정

    3_Reclassify_Evidence:
      action: |
        모든 증거를 재분류한다:
        - Observed: 프로젝트 코드에서 직접 확인 (file:line)
        - Unverified: 라이브러리/프레임워크 기본값에 의존, 코드에서 확인 불가
        - Invalidated: 보고서의 증거가 실제 코드와 불일치
      output: "Finding별 증거 감사 결과"

    # -----------------------------------------------------------------
    # Phase R1.2: Semantic Taint Re-trace (의미론적 taint 재추적)
    # -----------------------------------------------------------------
    # Finding이 "user input → unsafe sink" 형태의 주장을 포함할 때,
    # 파일:라인 존재만 확인하는 것이 아니라 source→sink 경로의 모든 홉에서
    # sanitizer/validator/parameterization이 있는지 독립 재추적한다.
    # CRITICAL/HIGH는 필수, MEDIUM/LOW는 샘플링 (최소 20%).
    # -----------------------------------------------------------------
    3_5_Taint_Path_Retrace:
      trigger: "severity in [CRITICAL, HIGH] OR 샘플링 대상 MEDIUM/LOW"
      procedure:
        1_Read_Source_Context:
          action: "Finding의 source 지점 파일:라인 ±20줄을 Read"
          check: "해당 라인에서 실제로 사용자 입력/외부 데이터가 유입되는가?"
        2_Read_Sink_Context:
          action: "Finding의 sink 지점 파일:라인 ±20줄을 Read"
          check: "해당 라인이 정말로 위험한 sink인가? (exec/query/eval/write/render)"
        3_Hop_Trace:
          action: |
            source에서 sink까지의 호출 경로를 Grep으로 역추적한다.
            중간 함수 호출 각각(홉)에서 다음을 독립 확인:
            - parameterization (prepared statement, $1 placeholder)
            - sanitization (escape, encode, validate, strip)
            - type coercion (parseInt, zod.parse)
            - access control (if role !== 'admin' return)
          ast_augmented_trace: |
            ast-context.yaml이 존재하면 call_graph/data_flows/taint_paths를 활용하여
            Grep 기반 역추적을 보강한다:
            - call_graph에서 caller→callee 체인을 구조적으로 확인
            - data_flows에서 파라미터 전달 경로를 대조
            - taint_paths에서 source/sink 후보와 sanitizer 힌트를 대조
            - Grep이 놓친 간접 호출(콜백, 이벤트 핸들러)을 call_graph에서 보충
            AST 경로와 Grep 경로가 불일치하면 양쪽 모두 기록하고 수동 확인 권고.
        4_Classify:
          Verified_Taint_Path:
            조건: "공격자 통제 값의 실제 전달·실행 가능 경로·보안 속성 위반과 방어 불충분을 확인"
            액션: "Observed_Taint_Verified 기록; 영향도/전제로 심각도를 별도 산정"
          Mitigated_Path:
            조건: "해당 값·sink·출력 문맥에 유효한 방어와 우회 조건을 원본으로 확인"
            액션: "잔여 위험을 재평가; 전 경로 반증 시 기각, 부분 완화 시 근거 있는 조정. 일괄 1단계 강등 금지"
          Unreachable_Path:
            조건: "대상 배포/공격자 모델에서 진입 경로 불가능을 증거로 확인; caller 0건만으로 불가"
            액션: "해당 주장의 도달성 반증 기록; 자동 LOW 처리 금지"
          Incomplete_Trace:
            조건: "동적 호출, 파싱/범위 제한, 분기·값 전달 또는 운영 전제를 확인하지 못함"
            액션: "미검증 조건과 next_checks 기록; 핵심 조건 미해결 시 Pending/Backlog로 라우팅하고 확정하지 않음"

      output_field: "Finding.evidence.taint_trace = { classification, hops[], sanitizers_found[] }"

    # -----------------------------------------------------------------
    # Phase R1.3: Response Reflection Re-trace (응답 반영 역추적)
    # -----------------------------------------------------------------
    # Finding이 프록시/게이트웨이 응답 반영 취약점을 주장할 때,
    # 업스트림 응답 → 클라이언트 전달 경로의 필터링 여부를 독립 재추적한다.
    # R1.2가 "사용자 입력 → 싱크" 방향이라면,
    # R1.3은 "업스트림 응답 → 클라이언트 싱크" 역방향을 검증한다.
    # -----------------------------------------------------------------
    3_7_Response_Reflection_Retrace:
      trigger: "Finding이 응답 헤더/바디 반영, 프록시 패스스루, 게이트웨이 응답 관련인 경우"
      procedure:
        1_Identify_Proxy_Code:
          action: "업스트림 fetch/request → 응답 → 클라이언트 전달 코드를 Read"
          check: "해당 코드가 실제로 프록시/중계 역할을 수행하는가?"
        2_Header_Passthrough_Check:
          action: "응답 헤더 전달 방식을 확인"
          check: |
            - allowlist 기반인가? (안전)
            - denylist 기반인가? (위험 — 누락 헤더 존재 가능)
            - 전체 패스스루인가? (위험)
            - Set-Cookie, Location, Access-Control-*, Content-Type이 통과하는가?
        3_Body_Passthrough_Check:
          action: "응답 바디 전달 방식을 확인"
          check: |
            - Content-Type이 강제되는가? (예: application/json 고정)
            - 업스트림이 text/html을 반환하면 클라이언트에서 렌더링 가능한가?
            - 에러 응답에 내부 URL/호스트명/스택 트레이스가 포함되는가?
        4_Classify:
          Verified_Reflection:
            조건: "위험 헤더가 allowlist 없이 통과, 또는 Content-Type 미강제"
            액션: "Finding 심각도 유지, 증거 태그 = Observed_Response_Reflection"
          Mitigated_Reflection:
            조건: "allowlist 기반 헤더 필터링 + Content-Type 강제"
            액션: "잔여 영향·적용 범위·우회 가능성으로 재평가(일괄 하향 금지) + objection type=response_mitigated"
          Not_Applicable:
            조건: "해당 코드가 프록시/중계가 아님, 또는 응답이 클라이언트에 미전달"
            액션: "Finding 기각 + objection type=not_proxy_pattern"
      output_field: "Finding.evidence.response_trace = { classification, header_filter, body_filter, dangerous_headers[] }"

    4_Verify_Reference_Fields:
      action: |
        각 Finding에 CWE + OWASP_Top10 필수 참조가 존재하는지 확인한다.
        누락 시 objection type: "reference_missing"으로 이의 제기.
      check:
        - "CWE 필드가 존재하고 'CWE-' 접두사 + 숫자 형식인가?"
        - "OWASP_Top10 필드가 존재하고 A01~A10 또는 'N/A'인가?"
        - "API 도메인 활성 프로젝트에서 OWASP_API_Top10이 존재하는가?"

  For_Each_Healthy_Pattern:
    1_Verify_Healthy_Claim:
      action: |
        "✅ Healthy" 판정의 근거를 코드에서 재확인한다.
      check:
        - "Healthy 판정의 근거가 Observed인가 Unverified인가?"
        - "Healthy 판정이 특정 라이브러리 동작에 의존하는가?"
        - "Healthy 판정이 다른 Finding과 모순되는가?"

    2_Probe_Healthy_Gaps:
      action: |
        Healthy 판정 영역에서 보고되지 않은 위험이 있는지 탐색한다.
        특히 Credential_Exposure_Boundary 관점에서
        자격 증명의 접근 경계를 재확인한다.

  For_Each_Live_Verification:
    설명: |
      Pentest 보고서에 라이브 검증(Phase 6) 결과가 포함된 경우,
      해당 결과의 인과관계를 독립적으로 감사한다.
      API 응답만으로 취약점을 판정한 경우 오탐 가능성이 높다.

    1_Response_vs_State_Consistency:
      action: |
        라이브 검증에서 "CONFIRMED"로 판정된 Finding에 대해:
        - API 응답(HTTP status, body)만 근거인가, 상태 변경(State Delta)이 입증되었는가?
        - 상태 변경이 입증되지 않은 "CONFIRMED"는 과대 판정(Overstatement) 의심
      check:
        - "CONFIRMED 판정에 State Delta 증거(전후 스냅샷)가 포함되어 있는가?"
        - "202 Accepted 응답을 근거로 CONFIRMED 판정하지 않았는가?"
        - "fire-and-forget 아키텍처 분석이 선행되었는가?"

    2_Causality_Attribution:
      action: |
        라이브 검증에서 관찰된 상태 변화가 POC에 의한 것인지,
        시스템의 자연적 행동에 의한 것인지 인과관계를 검증한다.
      check:
        - "대조군(Control Group)이 설정되었는가?"
        - "대조군 없이 관찰된 변화를 POC에 귀인하지 않았는가?"
        - "게임/실시간 시스템의 AI 행동, 틱 처리 등 자연적 변화를 배제하였는가?"
        - "변화의 시점이 POC 전송 시점과 인과적으로 일치하는가?"

    3_Verification_Method_Completeness:
      action: |
        라이브 검증에 사용된 기법의 완전성을 평가한다.
      check:
        - "Response Semantics Analysis가 수행되었는가?"
        - "Failure Injection으로 fire-and-forget 여부를 확인하였는가?"
        - "Differential Testing 또는 Control Group이 적용되었는가?"
        - "통합 프로토콜(Integrated Verification Protocol)을 따랐는가?"
      reclassify:
        전체_프로토콜_준수: "Verified — 라이브 검증 결과 신뢰 가능"
        부분_프로토콜: "Partially Verified — 미수행 기법 명시 + 판정 불확실성 기록"
        응답_코드만_근거: "Unverified — 라이브 검증 결과 신뢰 불가, 재검증 필요"

    4_Blind_Accept_Detection:
      action: |
        다음 패턴이 보고서에서 감지되면 즉시 경고 플래그를 설정한다:
      patterns:
        - "응답 202 Accepted + {success: true, accepted: true} → CONFIRMED 판정"
        - "fire-and-forget 프록시 분석 없이 API 응답으로 판정"
        - "상태 조회 없이 액션 전송 결과만으로 판정"
        - "대상 에이전트/리소스의 전후 상태 비교 없음"
      경고_시_조치: |
        - CONFIRMED → BLIND_ACCEPT 재분류 권고
        - 심각도 CRITICAL/HIGH → LOW/Informational 하향 권고
        - 코드 분석으로 최종 처리 계층(Module)의 인증 로직 확인 필요
```

---
