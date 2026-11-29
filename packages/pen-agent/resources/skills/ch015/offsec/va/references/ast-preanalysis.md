> 로드 시점: Phase 0.8, --mode ast인 경우. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

### Phase 0.8: AST Pre-Analysis (--mode ast)

산출물/설정/판정의 정본은 [분석 계약](../../../../../docs/analysis-contract.md)이다.
AST의 유한한 sink/sanitizer 패턴은 탐색 보조 수단이며 위 방법론 전체를 대체하지 않는다.

```yaml
AST_Pre_Analysis:
  trigger: "--mode ast 지정 시 Phase 0.5 Binding 완료 후 실행"
  ownership: |
    /ch015:run 오케스트레이션에서는 OffSec Lead가 Recon 직후, VA fanout 결정 전에
    1회 실행한다. VA Agent별 중복 실행 금지.
    /ch015:va direct 실행에서만 VA가 fallback으로 직접 실행할 수 있다.
  skip_when: "기본 --mode llm 또는 AST 모드 미지정 시 건너뜀"

  execution: |
    Bash로 lib/ch015/ast/context-builder.js를 실행한다:
    node {ch015_root}/lib/ch015/ast/context-builder.js {target_path}

    이 스크립트는:
    1. 공통 source inventory 수집 후 지원 파일 파싱 (500개씩 배치 처리하며 전체 지원 파일 순회, 누락/복구 기록)
    2. Semgrep 정적 스캔 (미설치/오류/부분 결과를 상태로 기록)
    3. 콜 그래프 추출 (함수 정의, 호출 관계, 엔트리포인트)
    4. 구조적 데이터 흐름 추출 (함수 간 파라미터 전달 체인)
    5. source→sink taint 후보 경로 추출 (검증 전 후보)
    6. evidence_packets와 analysis_health를 포함해 {engagement_dir}/ast/ast-context.yaml에 저장

    ⚠️ 중요: AST 출력의 taint_paths는 후보 신호다.
    최종 보안 판단(취약점 확정, 심각도, 영향도, 악용 가능성)은
    AST 계층이 아닌 LLM/Verifier가 코드 근거로 재검증하여 수행한다.

  output: "{engagement_dir}/ast/ast-context.yaml"
  timeout: "Semgrep 실행 기본 120초; 전체 분석 제한이 아님"

  fallback: |
    complete만 성공이다. partial/failed이면 산출물과 원인을 보존하고 Lead에 알린다.
    기본 fallbackToLlm=true에서는 미처리 범위를 LLM 보완 작업으로 넘기고 나머지 분석을 계속한다.
    명시적으로 fallbackToLlm=false인 경우에도 다른 독립 분석 단위는 계속 처리하며,
    부분 AST 결과를 삭제하거나 해당 분석을 complete로 재표기하지 않는다.
    analysis_health.traversal.structural/security의 first_unreviewed_entry_index가 있으면
    entry_points의 해당 0-based 위치부터 끝까지 원본 소스를 검토한다. 첫 항목도 부분 처리됐을 수 있다.
    큰 산출물은 AST query의 --batch/--entries로 전체 파일 목록과 진입점을 페이지별 조회하고
    analysis_order_index >= first_unreviewed_entry_index를 검토한다. 이전 인덱스에 순서 정보가
    없으면 진입점 전체를 검토한다. CLI follow_up.flow_review의 remaining_entry_count와 대조한다.

    폴백 시 Recon 출력의 ast_fallback_impact 필드에 잃어버린 데이터 유형을 기록:
    - call_graph: "함수 호출 관계 미생성 → A1/A2 미들웨어 도달 경로를 Grep 기반으로 추적해야 함"
    - data_flows: "파라미터 전달 체인 미생성 → A3/A4 taint 추적을 LLM 코드 읽기로 수행해야 함"
    - entry_points: "라우트 핸들러 자동 추출 실패 → Recon V3 Entry Point Completeness로 보완"
    - semgrep_findings: "정적 스캔 결과 없음 → Phase 1-2에서 패턴 매칭을 수동 Grep으로 수행"
    Phase 1 시작 시 이 필드를 참조하여 해당 차원에서 Grep/Read 보완 탐색을 강제한다.

  Phase_1_연계: |
    ast-context.yaml이 존재하면 Phase 1 시작 시 VA 에이전트에게 다음을 지시:
    "AST Pre-Analysis 결과가 {engagement_dir}/ast/ast-context.yaml에 있습니다.
     analysis_health를 먼저 확인하고, 큰 결과는 ast-index.json 경로의 query.js로
     파일/진입점/호출을 페이지별 조회하세요. 전체 YAML을 한 번에 컨텍스트에 넣지 마세요.
     이 데이터는 구조적 사실과 taint 후보 신호를 포함하며, 최종 보안 판단은 포함하지 않습니다.
     당신이 직접 보안 판단을 수행해야 합니다:

     - data_flows: 엔트리포인트에서 시작하는 함수 간 파라미터 전달 체인.
       어떤 데이터가 어디로 흘러가는지 구조적으로 보여줍니다.
       이 흐름이 보안상 위험한지는 당신이 코드를 읽고 판단하세요.
     - taint_paths: source→sink 후보 경로입니다.
       후보 신호일 뿐이므로 source/sink 의미, sanitizer 효과, 도달 가능성을 반드시 재확인하세요.
     - call_graph: 함수 호출 관계. 인증/인가 미들웨어 존재 여부,
       특정 함수까지의 도달 경로를 파악하는 데 활용하세요.
     - entry_points: HTTP 라우트 핸들러 목록. 공격 표면 매핑에 활용하세요.
     - semgrep_findings: Semgrep 정적 스캔 결과 (있는 경우).
     - analysis_health/source_inventory/parse_failures: 실제 범위, 누락, 복구와 제한을 먼저 확인.
       흐름 상한의 first_unreviewed_entry_index부터는 AST 후보가 없어도 원본 진입점을 검토.
     - evidence_packets: 짧은 발췌와 내용 해시, 미검증 조건, 후속 질문.
       발췌 밖 미들웨어/호출자/분기·방어 로직은 원본에서 추가 확인.
       source_reaches_sink와 confidence는 휴리스틱이며 증명이나 확률이 아님.

     AST 데이터는 구조적 지도와 후보 신호이며, 보안 판단의 근거는 코드 자체입니다."

  Agent_Fanout_불변식:
    - "--mode ast는 Agent 수를 늘리지 않는다."
    - "sequential VA 1개 또는 grouped VA 4개가 동일 ast_context_path를 공유한다."
    - "'AST 기반 8차원 진단'은 AST 컨텍스트를 참고해 A1-A8을 분석한다는 뜻이며 VA 8개 실행이 아니다."

  AST_차원별_활용:
    A1_인증: "콜 그래프에서 핸들러 호출 경로에 인증 관련 함수 존재 여부 확인"
    A2_인가: "엔트리포인트별 미들웨어/데코레이터 호출 패턴 분석"
    A3_데이터흐름: "data_flows에서 파라미터 전달 체인을 따라 위험 판단"
    A4_입출력: "data_flows의 terminal 호출과 arguments를 기반으로 데이터 노출 여부 판단"
    A5_시크릿설정: "Semgrep 시크릿 후보와 실제 설정/권한 경로 대조"
    A6_의존성: "Semgrep findings + entry_points 기반 외부 의존성 분석"
    A7_에러관찰: "에러 처리와 로깅 함수로의 데이터 전달 경로 추적"
    A8_리소스가용성: "자원 할당·반복·외부 호출 경로의 제한과 운영 전제 확인"
```

---
