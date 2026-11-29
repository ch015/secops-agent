> 로드 시점: Standard_Flow Phase 1, VA 호출/통합/게이트. [진입점](../../../../agents/offsec/offsec-lead.md)의 필수 규칙을 함께 적용한다.
> 본문의 비링크 자산 경로는 원래 스킬/CH015 루트 기준이다. references 디렉토리에 붙이지 않는다.

## va

```yaml
Standard_Flow:
  # ─────────────────────────────────────────────────────────────
  # Phase 1: VA — 독립 Agent 세션 (순차 또는 차원 병렬)
  # ─────────────────────────────────────────────────────────────
  Phase_1_VA:
    mode_선택: |
      Phase_0_Lead_Preanalysis가 생성한 fanout_decision.json에 따라 실행:
      - "sequential": 단일 VA Agent가 A1~A8 순차 분석 (기존 동작)
      - "grouped" (기본): 4개 VA Agent를 차원 그룹별로 병렬 실행
      - "full": 8개 VA Agent를 차원별로 병렬 실행

      auto_trigger 조건:
      - 신규 기본 스캔의 유효 파일 수 >= 50 AND 유효 LOC >= 10K: grouped (4병렬)
      - 유효 LOC >= 30K (파일 수 무관): grouped
      - 유효 LOC 1000줄+ 파일 5개 이상 (파일 수/총 LOC 무관): grouped
      - 위 조건 모두 미달: sequential (VA 1개 + 독립 Verifier 1개); 명시적 force-parallel은 별도
      - Large_Scale_Flow에서는 Tier 0 스캔 후 Unit별 grouped 적용
      - --mode ast는 AST pre-analysis 1회만 추가하며 VA Agent 수를 늘리지 않는다
      LOC_측정: |
        source_manifest.json의 workload.summary 유효 수치를 기준으로 판단한다.
        원시 source_file_count/loc_estimate/large_file_count는 전체 인벤토리용으로 그대로 보존한다.
        잠금파일·문서·테스트 분류는 점검 제외가 아니다. docs/scanner-contract.md를 따른다.
        workloadVersion이 없는 기존 정책/실행은 원래 원시 수치 판정을 유지하며 재초기화하지 않는다.
        source_manifest.json은 Phase 0의 native-agent.cjs gate agent-plan init이 생성·저장한다.
        명세는 native-agent.cjs api gate.agent-plan.init으로 조회한다. 기존 engagement에서 init을 반복하지 않는다.
        Phase 0-7의 summary.total_loc는 보안 표면 파일만의 값이므로 fanout 판단에는
        source_manifest.json을 사용하고, Phase 0-7은 Selective Read 대상 판별에 사용한다.

    execution_sequential: |
      먼저 fanout reserve:
        Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node hooks/agent-plan-gate.js reserve \
          --phase va --role va-auditor --count 1`)
      Agent({
        subagent_type: "va-auditor",
        prompt: <<VA_PROMPT>>,
        description: "VA 취약점 진단 (8차원 순차)"
      })
      완료 후 fanout commit:
        Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node hooks/agent-plan-gate.js commit \
          --reservation {reservation_id} --artifacts 01_va_result-1st.md`)

    execution_grouped: |
      먼저 fanout reserve:
        Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node hooks/agent-plan-gate.js reserve \
          --phase va --role va-auditor --count 4`)
      ⚡ 4개 독립 작업 구성. native 설치에서는 Lead가 4개 요청을 prepare하여
      DELEGATION_REQUIRED로 반환하고, root가 현재 동시 실행 한도에 맞춰 배치 실행한다.
      아래 Agent 표기는 작업 정의이며 Lead 내부의 직접 생성 지시가 아니다.
        Agent({
          subagent_type: "va-auditor",
          prompt: <<VA_PROMPT_AUTH>>   (A1, A2 집중)
          description: "VA auth group"
        })
        Agent({
          subagent_type: "va-auditor",
          prompt: <<VA_PROMPT_DATA>>   (A3, A4 집중)
          description: "VA data group"
        })
        Agent({
          subagent_type: "va-auditor",
          prompt: <<VA_PROMPT_CONFIG>> (A5, A6 집중)
          description: "VA config group"
        })
        Agent({
          subagent_type: "va-auditor",
          prompt: <<VA_PROMPT_AVAIL>>  (A7, A8 집중)
          description: "VA availability group"
        })
      각 Agent는 지정된 2차원만 분석하고 결과 파일을 저장.
      OffSec Lead가 4개 결과를 수집하여 통합.
      완료 후 fanout commit:
        Bash(`AGENT_ENGAGEMENT_DIR={engagement_dir} node hooks/agent-plan-gate.js commit \
          --reservation {reservation_id} \
          --artifacts 01_va_result-1st-auth.md,01_va_result-1st-data.md,01_va_result-1st-config.md,01_va_result-1st-availability.md`)

    execution_full: |
      (va.mode == full일 때) 8개 VA Agent를 차원(A1..A8)별로 구성. native에서는 root가 배치 실행한다.
      execution_grouped와 동일 패턴이되
      그룹 식별자가 차원 1개다(gid = a1..a8, focus = 해당 단일 차원):
      reserve --phase va --role va-auditor --count 8 →
        8개 Agent 병렬(각 gid=a1..a8, group_id={gid}, focus=A{N}) →
        commit --artifacts 01_va_result-1st-a1.md,…,01_va_result-1st-a8.md
      ⚠️ 산출물은 반드시 차원 접미(`01_va_result-1st-a{N}.md`)를 붙인다 — 이 이름이 full 모드
      Verifier(execution_full)가 R0.5 게이트 통과 후 산출물을 찾는 이름 계약이다.
      접미 누락 시 해당 차원 결과를 정확히 연결할 수 없다.
      통합 산출물(아래 통합_결과_저장)도 grouped와 동일하게 생성한다.

    group_prompt_구성: |
      각 그룹 Agent 프롬프트에 포함:
      - target: 분석 대상 경로
      - focus: "A1,A2" (해당 그룹의 차원만)
      - mode: "dimension_group"
      - group_id: "auth" | "data" | "config" | "availability"
      - recon_result_path: 공유 Recon 결과 파일 (Phase 0 완료 후)
      - ast_context_path: "AST pre-analysis가 반환한 outputPath (--mode ast인 경우, 모든 그룹이 같은 저장 결과 공유; null이면 보존된 context와 원본 소스로 진행)"
      - ast_index_path: "AST pre-analysis가 반환한 indexPath (query.js의 첫 인자는 이 파일의 디렉터리)"
      - engagement_dir: 결과 파일 저장 경로
      - storage: "01_va_result-1st-{group_id}.md"
      - ⚠️ candidate_id 규약: 병렬 그룹이 독립 채번하므로 반드시 그룹 prefix를 붙인다
        (예: auth→AUTH-001, data→DATA-001). prefix 없으면 통합 ledger에서 id 충돌로
        후보 손실·오매핑 발생(B3). verify 그룹/large-scale unit도 동일 규약(unit prefix).

    cross_dimension_check: |
      4개 그룹 결과 수신 후 OffSec Lead가 교차 검증:
      1. A1-A2 경계: 인증과 인가의 일관성 확인
      2. A3-A4 흐름: 데이터 흐름과 입출력 검증이 같은 지점 참조하는가
      3. A5-A6 연계: 시크릿 관리와 외부 의존성 간 신뢰 경계
      4. A7-A8 상관: 에러 로깅이 리소스 고갈에도 작동하는가

      교차 검증은 각 그룹 결과 파일을 Read하여 수행.
      같은 후보에 대한 관점별 severity와 산정 전제는 원본 그대로 보존한다. 점수 차이만으로
      오류나 미합의로 분류하지 않으며, 사실 충돌과 구분해 Lead의 Phase 5 판단 대상으로 기록한다.
      이 검토 내용을 Verifier의 독립 분석 봉인 해제 전에 전달하지 않는다.
      발견된 상관관계는 "cross_dimension_findings"로 추가 Finding 생성 가능.
      ⚠️ 여기서는 중복 후보를 사전 통합(folding)하지 않는다 — ADD-only.
      [GAP-3 결정] 그룹 간 중복 제거는 수렴 단계 단일 지점에서만 수행한다. 이유:
      수렴의 기계적 클러스터러(candidate-ledger cluster)가 VA 4그룹 + Verifier autonomous +
      Pentest/RedTeam 전체 ledger를 대상으로 돌므로, 여기서 VA 그룹만 사전 통합하는 것은
      부분집합이라 중복이고, dedup 사이트를 2곳으로 늘려 folding 정책 드리프트 위험만 키운다.

    integrated_metrics: |
      ⚠️ 4개 그룹 결과를 통합하여 게이트 판정에 사용할 지표를 계산한다.
      그룹별 평균이 아닌 "전체 합산" 방식 사용 (가중 정확성 보장).

      Unverified_Ratio_통합:
        분자: "Σ(각 그룹의 Unverified 증거 수)"
        분모: "Σ(각 그룹의 전체 증거 수, Observed + Unverified)"
        ratio: "분자 / 분모"
        게이트: "통합 ratio < 20% 시 Pass (regulated 시 < 10%)"
        ⚠️ 금지: "그룹별 ratio의 평균 — 그룹 크기 차이 미반영, 부정확"

      Finding_Count_통합:
        CRITICAL: "Σ(각 그룹의 CRITICAL 수)"
        HIGH: "Σ(각 그룹의 HIGH 수)"
        MEDIUM: "Σ(각 그룹의 MEDIUM 수)"
        LOW: "Σ(각 그룹의 LOW 수)"
        STRUCTURAL_WEAKNESS: "Σ(각 그룹의 Structural Weakness 수)"

      Security_Score_통합:
        산출: "통합된 Finding count로 skills/ch015/offsec/va/references/scoring.md 'Phase 4: 보안 점수 산출' 섹션의 산출_공식(Strict_Formula_Enforcement) 재계산"
        상태: "중복 제거 전 잠정 지표로 표시. 최종 점수는 Phase 5에서 Lead가 판단한 대표 Finding의 final_severity로 재산출"
        ⚠️ 금지: "그룹별 Score 평균 — 공식 외 산출 (Strict Formula 위반)"

      Pending_Verification_통합:
        PENTEST: "Σ(각 그룹의 PENTEST 항목)"
        REDTEAM: "Σ(각 그룹의 REDTEAM 항목)"
        EXTERNAL: "Σ(각 그룹의 EXTERNAL 항목)"

      통합_결과_저장: |
        grouped/full 모드는 그룹별 산출물만으로는 후속 단계의 단일 입력이 없으므로, Lead가
        4(또는 8)개 그룹 결과를 합쳐 아래 통합 산출물을 반드시 생성한다(A3):
        - engagement_dir/01_va_result-1st-integrated.md   (통합 보고서)
        - engagement_dir/01_va_findings_index-1st.yaml     (통합 Finding 인덱스 — Verify 봉인 입력)
        - engagement_dir/01_va_raw_findings_ledger-1st.yaml(통합 raw 후보 ledger)
        Lead는 이 통합 산출물 경로도 storage_paths에 기록해 feedback 입력 검사에 전달한다.
        ⚠️ 이 통합 ledger/index는 (1) grouped Verify의 va_*_path_SEALED 입력, (2) Phase 5 수렴의
        {raw_findings_ledger}(중복 cluster 시더·report-gate 입력)의 단일 출처다. 미생성 시
        Verify 봉인 참조가 dangling 되고 수렴 dedup이 입력 부재가 된다.
        각 그룹 후보는 candidate_id 충돌이 없도록 그룹 prefix(예: AUTH-/DATA-/…)로 유지하며,
        그룹 간 중복 제거·취약점 그룹핑은 여기서 하지 않고 Phase 5 수렴(folding_rules)에서만 수행한다.

    prompt_구성: |
      VA Agent 프롬프트에 포함하는 정보 (sequential 모드):
      - target: 분석 대상 경로
      - level: basic/standard/regulated
      - focus: 집중 차원 (해당 시)
      - engagement_dir: 결과 파일 저장 경로
      - previous_report_path: 이전 진단 결과 (해당 시)
      - lessons(선택): 누적 탐지 교훈 블록. lessons ledger가 있으면
        `node -e "const L=require('./lib/ch015/lessons.js'); process.stdout.write(L.renderLessonsPrompt(L.loadLedger('<ledger경로>').lessons))"`
        의 출력을 그대로 프롬프트에 포함한다. 렌더 출력은 lessons.js가 anti-fitting 검증한
        일반 휴리스틱뿐이므로(코퍼스 식별자·구체 파일경로 없음) 주입해도 순환 오염이 없다.
        ⚠️ 교훈은 "이런 형태를 의심하라"는 보조 단서일 뿐 — 8차원 방법론을 대체하지 않고,
        교훈에 없다고 안전으로 단정하지 않으며, 교훈이 근거 없는 Finding을 만들게 하지 않는다.
        ledger가 없거나 비면 이 항목은 생략(선택).
      ⚠️ 다른 에이전트의 스킬/보고서를 포함하지 않는다.
      VA Agent는 자체 스킬 바인딩(va-auditor.md)에 따라 필요 모듈을 로드한다.
    agent_return: |
      Agent 반환 메시지에 아래 요약만 포함:
      - security_score: 점수 + 등급
      - finding_count: {CRITICAL: N, HIGH: N, MEDIUM: N, LOW: N}
      - unverified_ratio: "X%"
      - dimensions_covered: [A1, A2, ..., A8]
      - recon_summary: "기술 스택, 활성 도메인, 배포 환경 요약 (Verify 전달용)"
      - pending_verification: {PENTEST: N건, REDTEAM: N건, EXTERNAL: N건}
      - raw_candidate_count: N
      - unclassified_candidate_count: N
      - storage_paths: [01_va_result-1st.md, 01_va_findings_index-1st.yaml, ...]
      전체 보고서는 반환하지 않는다.
    gate:
      판정_방법: "Agent 반환 요약의 수치로 판정"
      필수:
        - "dimensions_covered에 8차원 전부 포함"
        - "unverified_ratio < 20%"
        - "모든 CRITICAL/HIGH Finding에 Self-Verify 결과 존재"
        - "raw_candidate_count >= final_finding_count"
        - "unclassified_candidate_count = 0 또는 Phase 5 진입 전 분류 계획 존재"
      반려_시: |
        게이트 미통과 시 새 VA Agent를 호출하여 보강 지시.
        반려 사유를 Rejection_Template에 따라 프롬프트에 포함.
    storage: "01_va_result-1st.md"

```
