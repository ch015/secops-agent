> 로드 시점: Standard_Flow Phase 0 및 VA 호출 전. [진입점](../../../../agents/offsec/offsec-lead.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## preanalysis

```yaml
Standard_Flow:
  # ─────────────────────────────────────────────────────────────
  # Phase 0: Lead Recon + Manifest/Fanout Initialization + Shared AST
  # ─────────────────────────────────────────────────────────────
  Phase_0_Lead_Preanalysis:
    ownership: "OffSec Lead 직접 수행 — VA Agent별 중복 실행 금지"
    steps: |
      1. skills/ch015/common/recon.md 기준으로 Recon을 1회 수행한다.
      2. Recon 결과를 state-tool.cjs write로 engagement_dir/00_recon_result.yaml 논리 경로에 저장한다.
      3. 바인딩 응답의 api.list_command로 공식 명령을 조회하고, api gate.agent-plan.init 명세를 확인한다.
         신규 engagement에서 native-agent.cjs gate agent-plan init을 정확히 1회 실행한다:
           node {CH015_ROOT}/scripts/install/native-agent.cjs gate agent-plan init \
             --analysis-mode {llm|ast} --verification-mode {verification_mode}
         배포물 복사본·외부 런타임은 생성 경로/원본/버전 근거를 확인한 후
         --scope-exclusions '[{"path":"...","reason":"...","evidence":"..."}]'로 init 전에 범위를 정한다.
         resources/release/build라는 이름만으로 제외하지 않는다. 정책과 inventory_exclusions를 확인한다.
         저장된 동일 정책을 AST가 재사용하므로 복사본에 AST를 먼저 돌린 뒤 버리는 중복 작업을 피한다.
         Claude는 스크립트 직후 --identity claude:{자신의_native_id}를 붙인다.
         이 명령은 기본 결정론 스캔을 수행하고 source_manifest.json + fanout_decision.json + 예약 상태를 함께 생성·저장한다.
         스캔은 소스 인벤토리 읽기와 함께 실행하며 별도 모델 세션을 생성하지 않는다 (llm/ast 공통).
         target과 engagement는 바인딩에서 전달된다. source_file_count, loc_estimate는 전체 원시 수치이고,
         에이전트 수는 workload.summary의 유효 파일 수·LOC·대형 파일 수를 사용한다.
         docs/scanner-contract.md의 기본 분류 계약을 따른다. 잠금파일은 의존성 목록 점검 분량,
         문서·테스트는 보조 검토 분량으로 계산하며 대상 목록·해시·원문 범위는 유지한다.
         실행 템플릿·보안 설정은 전량 계산한다. 생성 코드·불명확한 파일은 보수적으로 전량 계산한다.
         내부 JS 함수를 추정하여 require/node -e로 호출하거나 Promise/반환 필드를 추정하지 않는다.
         기존 engagement 재개 시 init을 반복하지 않고 state-tool read 및 gate agent-plan status를 사용한다.
      4. --mode ast이면 VA 호출 전에 AST pre-analysis를 1회 실행한다:
         AGENT_ENGAGEMENT_DIR={engagement_dir} node lib/ch015/ast/context-builder.js {target_path}
         기본 출력은 외부 engagement의 ast/ 논리 경로이며 새 실행의 본문은 state.db에 있다.
         실제 반환된 outputPath/indexPath를 전달하고 state-tool 또는 AST query로 조회한다.
         저장 실패 시 복구 기록을 사용하며 모든 저장이 실패하면 반환된 context와
         follow_up.output_errors를 보존한다. 잘못된 출력 링크를 수정·우회하려고 다른 분석을 중단하지 않는다.
         analysis_health와 source_inventory를 확인한다. partial/failed 출력도 근거로 보존하되
         성공한 전체 AST 분석으로 취급하지 않는다. 기본 fallbackToLlm=true에 따라 미처리 파일을
         LLM 보완 작업에 배정하고, 도구 오류 때문에 전체 진단을 종료하지 않는다.
         복수 저장소는 공통 workspace 루트를 target으로 사용하며 --repositories 경로1,경로2로 범위를 고정한다.
         동일 목록을 단계 3의 agent-plan init과 AST 실행에 전달한다.
      5. fanout_decision.json과 workload.summary를 확인한다. gate agent-plan workload --review-required true로
         분류 검토 파일을 100개씩 조회한다 (--offset에 next_offset을 전달하여 complete까지).
         Lead가 배포 관련성·분류 근거를 검토하고 중립 읽기 지침을 전달한다. 전체 manifest를 모델 문맥에 반복 로드하지 않는다.
         분류는 점검 제외나 검증 완료가 아니다. 의존성 메타데이터를 요약하고 각 그룹에 lockfile 전체를 반복 주입하지 않는다.
         요청된 공유 AST 처리 후 reserve/prepare로 전문가 과업을 준비한다.
    invariants:
      - "AST는 VA Agent별 실행 금지 — 공통 snapshot을 사용하고, 큰 지도는 lib/ch015/ast/query.js로 할당 파일의 페이지를 조회한다."
      - "파일 목록과 has_more/next_offset, failed/recovered/deferred/unsupported 상태를 보존한다. 조회·읽기 기록은 의미 검토 완료가 아니다."
      - "기본 스캔은 항상 실행하고 모델 Scanner 분해는 대규모일 때 실행한다. 작은 분석 분량은 VA 1개 + 독립 Verifier 1개로 진행한다."
      - "'8차원'은 분석 범위이지 Agent 8개 생성 사유가 아니다."

  # ─────────────────────────────────────────────────────────────
  # Attack Surface Priority (Phase 0 → Phase 1 Bridge)
  # ─────────────────────────────────────────────────────────────
  Attack_Surface_Priority_Rule:
    설명: |
      Phase 0-7(skills/ch015/common/recon/middleware-inventory.md)에서 산출된 attack_surface_priority를 기반으로
      VA Agent에게 분석 순서와 예산 배분을 지시한다.
      외부 공격자 시점에서 가장 먼저 닿는 곳을 먼저 깊게 분석한다.

    순서_규칙: |
      1. 미들웨어 먼저 (Middleware-First):
         middleware_inventory의 mandatory_read=true 파일을 VA prompt에 명시.
         "핸들러 분석 전에 보안 미들웨어를 먼저 Read하여 방어선을 이해하라."

      2. P0 → P1 → P2 → P3 순서:
         P0(무인증 외부 표면)부터 deep analysis.
         예산 부족 시 P2/P3는 구조 확인만으로 충분.

      3. Selective Read 적용:
         large_files에 strategy=selective_read로 마킹된 파일은
         selective-read.md 프로토콜 적용을 VA prompt에 명시.

    VA_Prompt_Injection: |
      각 VA Agent 프롬프트에 아래 [CH015 Attack Surface Context] 블록을 추가한다:

      ```
      [CH015 Attack Surface Context]
      middleware_files: [미들웨어 파일 경로 목록 — mandatory_read=true 대상]
      priority_P0_endpoints: [P0 엔드포인트 목록 — HTTP 도메인]
      domain_p0_context: |
        # 비-HTTP 도메인이 활성화된 경우 추가:
        active_domains: [활성 도메인 목록]
        domain_p0_entries:
          AI_ML: [프롬프트 삽입 경로, 도구 정의 파일, RAG 파이프라인 — ai-agent.md P0 기준]
          NativeClient: [IPC 핸들러, 파일 파서, 네트워크 리스너 — native-client.md P0 기준]
        domain_defense_files: [각 도메인의 방어선 파일 — mandatory_read=true]
        # Backend 전용 프로젝트에서는 이 필드가 비어있음 (priority_P0_endpoints만 사용)
      large_files: [500줄 초과 파일 목록 + strategy]
      instruction: |
        1. middleware_files + domain_defense_files를 먼저 전체 Read하세요.
        2. priority_P0_endpoints + domain_p0_entries를 먼저 deep analysis하세요.
        3. large_files는 selective-read.md에 따라 Grep→부분 Read하세요.
        4. 예산 잔여량에 따라 P1→P2→P3 순서로 확장하세요.
        5. 도메인별 P0 정의는 해당 overlay의 Domain_P0_Definition.분석_순서를 따르세요.
      ```

      domain_p0_context 생성 규칙:
        - Phase 0-2 도메인 판별에서 AI_ML/NativeClient/Mobile/SDK 활성화 시에만 포함
        - 해당 overlay의 Domain_P0_Definition.P0_식별_Grep_패턴으로 Grep하여 진입점 목록 생성
        - Backend 전용 프로젝트에서는 domain_p0_context를 비워둠 (기존 동작 유지)

    Grouped_Mode_추가규칙: |
      dimension_group(4병렬) 모드에서:
      - Auth 그룹(A1/A2): P0 미들웨어 파일 + P0 핸들러 우선
      - Data 그룹(A3/A4): P0/P1의 데이터 입출력 경로 우선
      - Config 그룹(A5/A6): 시크릿/의존성은 P0-P3 구분 불필요 (전체 적용)
      - Availability 그룹(A7/A8): P0 엔드포인트의 리소스 제한 우선

    Anti_Patterns:
      - "모든 엔드포인트를 동등하게 분석 → P0에 예산 부족"
      - "미들웨어를 읽지 않고 핸들러만 분석 → 인증 우회 경로 놓침"
      - "P0 분류에서 uncertain을 P1로 내림 → 무인증 표면 놓침"

```
