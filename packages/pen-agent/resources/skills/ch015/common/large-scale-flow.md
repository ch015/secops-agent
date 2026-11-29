# Large Scale Flow — 대규모 프로젝트 3-Tier 분석 프로토콜

> 기본 workload 스캔 후 서브프로젝트 5개 이상 / 유효 파일 500개 이상 / 유효 LOC 100K 이상의 프로젝트에
> 3-Tier Scanning + 모델 라우팅 + 배치 실행을 적용합니다.
> OffSec Lead가 필요 시 Read로 로드합니다.

---

```yaml
Large_Scale_Flow:
  description: "대규모 프로젝트 — 3-Tier Scanning + 모델 라우팅 + 배치 실행"
  trigger: |
    아래 조건 중 하나 이상 충족 시 자동 활성화:
    - 서브프로젝트(독립 빌드 단위) 5개 이상
    - source_manifest.workload.summary 유효 파일 500개 이상
    - source_manifest.workload.summary 유효 LOC 100K줄 이상
    CISO가 "--large-scale" 옵션으로 강제 활성화할 수도 있다.
    기본 결정론 스캔은 모든 새 실행에서 수행하고 이 Tier 0 모델 Scanner는 대규모 분해에만 추가한다.
    기존 workloadVersion 없는 실행은 저장된 fanout_decision과 원래 정책을 유지한다.

  Continuous_Execution: |
    ⚠️ 모든 Tier(0→1→Cross-Reference→2→Convergence→Report)를
    승인된 범위에서 순차 자동 실행한다. 정상 내부 인계는 전체 진단 중단이 아니다.
    실패한 도구/Unit만 보완 작업에 남기고 나머지를 계속 처리한다. 권한·예산을 초과하는
    작업은 재시도하지 않고, 기존 결과 수집과 PARTIAL 기록까지 수행한다.
    Tier 간 사용자 확인을 요청하지 않는다.
    각 Tier 완료 시 진행 상황만 간략히 출력하고 즉시 다음 Tier로 진행한다.
    예외: CISO가 명시적으로 "--step-by-step" 옵션을 지정한 경우에만 단계별 확인.

  Model_Routing: |
    설치형 native 실행은 scripts/install/native-execution.md가 우선한다:
    기본은 호스트 모델 inherit이며 아래 legacy model 인자를 자동 전달하지 않는다.
    명시적 사용자 모델 선택만 native prepare/spawn에 전달하고 실제 모델은 호스트 응답으로 확인한다.
    아래 agentModel 비용 라우팅 설명은 legacy/harness 실행용이다.
    ch015.config.json의 agentModel 설정 참조.
    - agentModel.costOptimized=true  → 아래 각 Tier의 config.agentModel.routing.* 값을 model로 사용한다.
    - agentModel.costOptimized=false → routing 값을 무시하고 모든 Tier를 agentModel.default로 실행한다.
    이 규칙은 이 파일의 모든 config.agentModel.routing.* 참조에 동일 적용된다.

  # ─────────────────────────────────────────────────────────────
  # Tier 0: Project Scanning (Haiku, 병렬)
  # ─────────────────────────────────────────────────────────────
  Tier_0_Scan:
    protocol: skills/ch015/common/project-scanner.md
    execution: |
      Agent({
        subagent_type: "ch015-scanner",
        model: config.agentModel.routing.tier0_scanner,
        prompt: <<SCANNER_PROMPT>>,
        description: "Tier 0 프로젝트 스캔"
      })
    prompt_구성: |
      먼저 skills/ch015/common/project-scanner.md를 Read하여 프로토콜을 로드한 뒤
      Phase S0~S5를 실행하라.
      대상: {target_path}
      engagement_dir: {engagement_dir}
      결과를 00_scan_manifest.yaml, 00_security_surface_map.yaml,
      00_api_inventory.yaml, 00_scan_plan.yaml로 저장하라.
      native 실행은 Lead가 role=scanner, phase=tier0-scan 요청을 prepare하고 ch015-scanner로 위임한다.
      프로토콜은 바인딩 후 반드시 Read로 로드한다. 모든 Unit의 target은 바인딩된 저장소 루트이며
      unit_path는 중립 분석 범위로 별도 전달한다 (자식 cwd/target을 Unit 디렉토리로 재바인딩하지 않음).
      Scanner의 네 산출물을 모두 반환받은 뒤 tier0-scan:scanner 예약을 commit한다.
    출력: |
      - Unit Manifest (서브프로젝트 분해)
      - Security Surface Map (Unit별 보안 파일 목록)
      - API Inventory (전체 엔드포인트)
      - Scan Plan (배치 계획 + 비용 추정)

  # ─────────────────────────────────────────────────────────────
  # Tier 1: Targeted VA (Sonnet, 배치 병렬)
  # ─────────────────────────────────────────────────────────────
  Tier_1_VA:
    execution: |
      Scanner 산출물은 docs/scanner-contract.md의 schema_version: 2를 따른다.
      gate agent-plan scan-check로 전체 인벤토리와 배정을 대조한다.
      Lead는 native prepare에 unit_id와 분석 지시를 전달한다. 파일 목록은 다시 작성하지 않는다.
      런타임이 Scanner 유닛의 전체 파일·우선순위·API·연결 책임·파일 수·LOC를 전달한다.
      새로운 요청에서 verify_group은 unit_id와 일치해야 한다.

    배치_크기: |
      동시 실행은 batch_policy.max_parallel 이내다. 한 에이전트가 끝날 때마다 결과를 수집하고
      native queue.scheduling의 free_slots/next_requests로 빈 슬롯을 즉시 채운다.
      배치 전체의 종료를 기다리지 않는다. 총 Unit 수를 16회로 제한하지 않는다.
      WAITING_FOR_BATCH는 용량 대기다. 실패한 Unit만 보완하고 다른 Unit은 계속한다.
      native phase=tier1-va, 산출물=01_va_result-1st-{unit_id}.md.

    targeted_모드: |
      Runtime unit scope의 모든 배정 파일을 검토하거나 미검토 사유를 기록한다.
      security_surface_map은 우선순위이며 파일 허용 목록이 아니다.
      source.read로 읽은 범위를 기록하고 실제 검토 근거를 결과 산출물에 남긴다.
      런타임이 지정한 cross_unit_flows의 owner는 해당 연결 흐름까지 검증한다.

    gate: "Standard_Flow와 동일 — 8차원 분석 완료 + Unverified < 20%"

  Tier_1_Review:
    배치_크기: "Verifier도 VA와 동일하게 3-4 Unit 이내로 배치 분할한다."
    native_contract: "phase=tier1-verify, verify_round=1st, verify_group=unit_id. 초안 → finalize-autonomous 후 02_verify_result-1st-{unit_id}.md를 반환한다."
    execution: |
      VA 배치 완료 후, Verifier Agent를 배치별로 호출한다.
      Verify도 config의 모델 설정에 따라 실행한다.

      native prepare(role=verifier, unit_id={unit_id}, phase=tier1-verify,
      verify_round=1st, verify_group={unit_id})로 요청을 준비한다.
      파일 목록은 VA와 동일하게 런타임이 중립적인 Scanner 산출물에서 공급한다.
      R0.5 Autonomous Discovery → finalize-autonomous 후에만 Lead가 VA 결과를 전달한다.
      초기 프롬프트에 VA 내용이나 봉인 결과 경로를 넣지 않는다.
      VA/Verify 합산 동시 실행 한도를 지키며 완료 슬롯을 즉시 재사용한다.

    피드백_루프: |
      이의 발생 시 Standard_Flow와 동일하게 피드백 루프 실행.
      VA feedback Agent도 Sonnet으로 실행.

  Tier_1_Cross_Reference:
    실행_주체: "OffSec Lead가 직접 수행"
    action: |
      Parallel_Flow의 Cross_Reference와 동일.
      모든 Unit의 결과 파일을 Read하여 교차 검증.
      Systemic Issue(SYS-XXX), Cross-Boundary Finding(CB-XXX) 식별.

  # ─────────────────────────────────────────────────────────────
  # Tier 2: Deep Audit (Opus, CRITICAL/HIGH만)
  # ─────────────────────────────────────────────────────────────
  Tier_2_Deep:
    condition: "Tier 1에서 CRITICAL 또는 HIGH Finding이 1건 이상"
    native_contract: "role=va-auditor, phase=tier2-deep 예약 1회, 산출물 08_deep_audit_result.md. 모델은 사용자 호스트 선택을 유지한다."
    execution: |
      CRITICAL/HIGH Finding만 추출하여 Opus Agent로 심층 검증한다.
      전체 보고서가 아닌 해당 Finding의 코드 체인만 집중 분석한다.

      Agent({
        subagent_type: "va-auditor",
        model: config.agentModel.routing.tier2_deep,
        prompt: "deep-audit 모드 — CRITICAL/HIGH Finding 심층 검증\n
                 target: {target_path}\n
                 findings_to_verify: [{finding_id, location, claim}]\n
                 va_report_path: {path}\n
                 engagement_dir: {dir}",
        description: "Tier 2 Deep Audit"
      })

    scope: |
      - 해당 Finding의 코드 체인 전체 추적 (entry point → 취약 코드 → 영향 범위)
      - 보상 제어 정밀 검증
      - 6-step 영향도 분석 보강
      - 증거 검증 (evidence-verification.md)

    결과_반영: |
      Tier 2 결과를 Tier 1 보고서에 병합하여 최종 보고서 생성.
      Tier 2에서 Invalidated된 Finding은 강등/제거.
      Tier 2에서 확인된 Finding은 실제 수행한 증거 검증 범위와 호스트가 보고한 모델을 기록한다. 모델명만으로 verified를 부여하지 않는다.

  # ─────────────────────────────────────────────────────────────
  # Tier 2: Pentest (조건부, Opus)
  # ─────────────────────────────────────────────────────────────
  Tier_2_Pentest:
    condition: "CISO verification_mode에 Pentest 포함 시"
    execution: |
      skills/ch015/common/offsec-lead/pentest-redteam.md의 Standard_Flow.Phase_4_Pentest와 동일.
      model: config.agentModel.routing.tier2_pentest
      입력은 Tier 1/2에서 확정된 Finding 요약.

  # ─────────────────────────────────────────────────────────────
  # Final: 통합 보고서
  # ─────────────────────────────────────────────────────────────
  Lead_Session_Continuity:
    설명: |
      Large Scale Flow에서 Lead 세션은 다수 Agent 결과를 누적하여
      컨텍스트 윈도우가 포화될 수 있다. Tier 경계에서 phase_state.json을
      확인하고, 누적 토큰이 warn_threshold(80%)에 도달하면
      현재까지 결과를 engagement_dir에 기록한 후 context를 정리한다.
    체크포인트: |
      - Tier 1 VA 배치 완료 시: phase_state.json의 cumulative_tokens 확인
      - Tier 1 Review 완료 시: Cross-Reference 시작 전 상태 점검
      - Tier 2 완료 시: Final Convergence 시작 전 상태 점검

  Final_Convergence:
    실행_주체: "OffSec Lead가 자신의 독립 세션에서 직접 수행 (추가 Agent 위임 아님)"
    action: |
      Large Scale Flow의 분산된 결과를 통합하여 최종 보고서를 생성한다.
      Standard_Flow의 Convergence와 달리, Unit별 분산 파일을 합치는 추가 절차가 필요하다.

    Step_1_Unit별_결과_수집: |
      각 Unit의 VA 결과 파일을 Read하여 Finding 목록을 추출한다:
      - 01_va_result-1st-{unit_id}.md → Finding 섹션 (과거 {unit_id}_va_result.md도 계수 호환)
      - {unit_id}_finding_summary.yaml → 요약 데이터
      - Unit별 raw findings ledger (존재 시) → 전체 후보와 상태
      Unit별 Finding에 소속 Unit ID를 태그한다 (F-U1-001, F-U2-001 등).
      Unit별 raw ledger를 candidate_id 충돌 없이 병합하여 consolidated ledger를 생성한다:
      → engagement_dir/09_raw_findings_ledger-consolidated.yaml
        (templates/raw-findings-ledger.template.yaml 스키마.
         파일명은 report-gate-hook.js LEDGER_RE 매칭 필수 — 임의 변경 금지)

    Step_2_Cross_Reference_반영: |
      00_cross_reference_result.md를 Read하여:
      - Systemic Issue (SYS-XXX): Unit 간 공통 패턴 → 통합 Finding으로 생성
      - Cross-Boundary Finding (CB-XXX): Unit 경계 취약점 → 신규 Finding 추가
      - 심각도 재조정: 교차 검증에서 변동된 심각도 반영

    Step_3_Deep_Audit_반영: |
      08_deep_audit_result.md가 존재하면 Read하여:
      - Tier 2에서 Invalidated된 Finding → 강등/제거
      - Tier 2에서 확인된 Finding → 실제 증거 검증 범위 기록 (모델명만으로 verified 표기 금지)
      - 보강된 6-step 영향도 분석 → 해당 Finding에 병합

    Step_4_Verify_조정_반영: |
      Unit별 Verify 결과 파일을 Read하여:
      - 심각도 조정 사항 반영
      - 이의 처리 결과 반영 (승인/기각/Disputed)

    Step_5_Pentest_RedTeam_반영: |
      (해당 시) Pentest/RedTeam 결과를 Standard_Flow와 동일하게 반영:
      - Pentest Route_F 검증 → Unverifiable_HTTP 재분류
      - RedTeam Phase 4.6 → Unverifiable_Infra 재분류

    Step_6_통합_Score_산출: |
      모든 조정이 반영된 최종 Finding 목록으로 Score를 산출한다:
      - Primary Score: 100 - (CRITICAL × 25 + HIGH × 10 + MEDIUM × 3 + LOW × 1)
      - Composite Pass: Score ≥ 85 AND CRITICAL=0 AND HIGH≤2 AND (CVSS≥9.0 Finding 건수)=0
      - Business Impact Score: Σ(심각도 × Asset_Value 가중치)
      ⚠️ Unit별 Score의 단순 평균이 아닌, 전체 Finding 통합 후 재산출.
      Asset Register는 Tier 0에서 전체 프로젝트 단위로 1회 생성되므로
      Unit별 Finding의 Asset_Value는 전체 Asset Register를 참조한다.

    Step_6.5_분류_게이트: |
      Standard_Flow의 Convergence(skills/ch015/common/offsec-lead/convergence-gates.md Phase_5_Convergence)와 동일한
      게이트를 최종 보고서 생성 "이전"에 적용한다:
      - consolidated ledger의 모든 candidate를 CONFIRMED/DOWNGRADED/FOLDED_INTO/
        BACKLOG/EXCLUDED/PENDING_PENTEST/PENDING_EXTERNAL/FALSE_POSITIVE/
        OUT_OF_SCOPE/DISPUTED 중 하나로 분류 (DOWNGRADED는 downgrade_reason 필수)
      - equivalence_review로 동일 취약점 MERGE/SPLIT/KEEP 판단 완료
        (Unit 경계를 넘는 Systemic Issue/Cross-Boundary 후보 포함)
      - 대표 Finding의 affected_instances에 Unit별 영향 대상 병합
      - UNCLASSIFIED 후보 0건 확인 — 1건 이상이면 최종 보고서 발행 금지
      - PENDING_PENTEST 후보가 pentest plan에 1:1 라우팅되었는지 확인
      분류 산출물: engagement_dir/09_convergence_classification.yaml
      (templates/convergence-classification.template.yaml 스키마.
       파일명은 report-gate-hook.js CLASSIFICATION_RE 매칭 필수 — 임의 변경 금지)

    Step_7_최종_보고서_생성: |
      va-report.template.md를 기반으로 통합 보고서를 생성한다.
      Standard Flow 보고서와 동일 구조에 추가 섹션:
      - Unit별 요약 테이블 (Unit ID, Score, Finding 수, 핵심 이슈)
      - Cross-Boundary Finding 섹션
      - Systemic Issue 섹션
      - Tier별 비용 실적 (scan_plan.yaml 대비 실적)
      - 전체 프로젝트 통합 Attack Surface Map

    Step_6.7_커버리지_매니페스트_방출: |
      coverage_units.yaml은 docs/scanner-contract.md의 schema_version: 2를 따른다.
      unit_reviews에 파일별 status/source_sha256/evidence를, flow_reviews에 연결별 담당·근거를 기록한다.
      gate agent-plan scan-coverage로 assigned/read/reviewed/unreviewed를 계산한다.
      수기로 적은 files_examined 또는 배정 사실만으로 완료를 표시하지 않는다.
      모든 파일의 실제 read 범위·소스 해시·검토 결과 해시와 연결 흐름 검증을 대조한다.
      미검토·미배정·불일치는 해당 범위만 보완한다. 나머지 분석은 계속하며 발행은 PARTIAL이다.
      기존 marker 없는 진단은 기존 프로토콜을 유지한다. 새 계약으로 완료됐다고 소급 표시하지 않는다.

    storage: |
      engagement_dir에 저장:
      - 09_raw_findings_ledger-consolidated.yaml (Unit별 raw ledger 통합본 — report-gate 입력)
      - 09_convergence_classification.yaml (분류 + equivalence review — report-gate 입력)
      - 09_large_scale_convergence.yaml (수렴 기록)
      - coverage_units.yaml (커버리지 게이트 입력 — 전수 커버리지 강제, 위 Step_6.7. 미방출 시 발행 차단)
      - 10_final_security_report.md (통합 최종 보고서 — 파일명이 report-gate-hook.js
        FINAL_REPORT_RE에 매칭되어 분류 산출물 미존재 시 fail-closed 차단됨)
    output: "CISO에 전달 — Executive Summary + 통합 Score + 수정 로드맵"

    CISO_전달_형식: |
      CISO에 전달하는 정보:
      - 전체 프로젝트 Security Score + 등급 + Composite Pass 결과
      - Business Impact Score
      - CRITICAL/HIGH Finding 요약 (Unit 소속 표시)
      - Cross-Boundary / Systemic Issue 요약
      - Unit별 Score 비교 테이블
      - 통합 수정 우선순위 로드맵 (Asset_Value 반영)
      - 상세 보고서 경로: engagement_dir/10_final_security_report.md
```
