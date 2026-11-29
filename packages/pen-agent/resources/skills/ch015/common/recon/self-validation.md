> 로드 시점: Phase 0 완료 및 Phase 0.5 진입 전 필수 검증. [진입점](../recon.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Recon Self-Validation (Phase 0 완료 직후)

Recon 결과는 하류 전체(체크리스트 로딩, depth 파일 선택, 차원별 분석 범위)를 결정하는 기초 데이터다.
Phase 0.5 Binding 진입 전에 아래 7개 검증을 수행하고, FAIL 항목이 있으면 조치 후 진행한다.

```yaml
Recon_Self_Validation:

  V1_Workspace_Boundary:
    check: "target_source_path가 engagement에서 허용된 workspace 경계 안인가?"
    method: |
      target_source_path를 realpath로 해석하고,
      AGENT_ENGAGEMENT_DIR 또는 사용자가 지정한 프로젝트 루트의 하위인지 확인한다.
      심볼릭 링크가 경계 밖을 가리키면 FAIL.
    on_fail: "Phase 0 중단. 경로 오류를 사용자에게 보고."

  V2_AST_Parse_Coverage:
    check: "분석 상태와 파싱/탐색/스캔 누락 범위가 명시되었는가?"
    method: |
      --mode ast 사용 시 analysis_health, parse_failures, source_inventory,
      stats.truncation과 scanner 상태를 읽는다. 복구된 파싱은 clean 성공이 아니다.
      실패율과 별도로 deferred/unsupported 파일 수 및 탐색 제한을 기록한다.
      아래 비율은 보완 우선순위 지침이며 complete 판정 임계치가 아니다.
    thresholds:
      warn: "> 20% 실패"
      fail: "> 50% 실패"
    on_warn: |
      경고 기록 + 실패 파일 목록을 Recon 출력에 포함.
      Phase 1에서 해당 파일들은 Grep/Read 기반 보완 탐색 대상으로 표시.
    on_fail: |
      partial/failed이면 Lead에 상태·산출물·원인을 전달하고 다른 분석을 계속한다.
      배포 기본 fallbackToLlm=true에서는 미처리 범위를 LLM 소스 검토로 보완한다.
      명시적으로 false여도 미처리 범위를 완료로 표시하지 않고 다른 독립 작업을 계속한다.
      미생성/불완전 데이터(call_graph, data_flows, entry_points, semgrep)를
      ast_fallback_impact에 기록하고 원래 상태를 유지한다.

  V3_Entry_Point_Completeness:
    check: "발견된 엔트리포인트 수가 프로젝트 규모 대비 합리적인가?"
    method: |
      1. 라우트 파일 수 기반 기대치 산출:
         Glob으로 라우트/컨트롤러 패턴 파일 수를 센다
         (예: **/route.ts, **/controller.*, **/api/**/*.go)
      2. Recon이 발견한 Entry Points 수와 비교
      3. 발견 수 < 라우트 파일 수 × 0.5 이면 누락 의심
    on_fail: |
      누락 의심 프레임워크/디렉토리를 식별하여 추가 탐색 수행.
      재탐색 후에도 차이가 크면 recon_gaps 필드에 기록하고 Phase 1 진행.

  V4_Language_Framework_Cross_Check:
    check: "감지된 언어/프레임워크가 실제 import문·코드 패턴과 일치하는가?"
    method: |
      1. 의존성 파일 기반 탐지 결과 (Language, Framework)
      2. 실제 소스 파일의 import/require/use 문에서 프레임워크 시그널 Grep
      3. 불일치 감지:
         - 의존성에 express 있는데 import문에 fastify만 있으면 → 프레임워크 오탐
         - import에 django 있는데 의존성 파일에 없으면 → 의존성 파일 불완전
    on_fail: |
      import 기반 재판별 수행. 양쪽 결과를 병기하고 import 기반을 우선.

  V5_Scale_Metrics_Recording:
    check: "프로젝트 규모 수치(source_file_count, LOC, subproject_count)가 측정·기록되었는가?"
    method: |
      Recon 완료 시 아래를 반드시 산출하여 출력에 포함:
      - source_file_count: find로 소스 파일 수 (제외 디렉터리 적용 후)
      - loc_estimate: wc -l 또는 cloc 기반 추정치
      - subproject_count: 독립 빌드 파일(package.json, go.mod 등) 기준
    on_fail: "수치 산출 실패 시 'unknown'으로 기록. Large Scale Flow 판별을 보수적(full)으로 적용."
    cross_check: |
      source_file_count < 10 이면 경로 오류 또는 제외 규칙 과다 의심 → V6 재확인.

  V6_Exclusion_Audit:
    check: "제외된 디렉터리 규칙이 소스 코드를 과도하게 배제하지 않았는가?"
    method: |
      1. 제외 적용된 디렉터리 목록을 기록:
         기본 제외: node_modules, vendor, dist, build, .git, __pycache__, .next, .nuxt
      2. 제외 디렉터리 내 소스 파일 존재 여부 샘플 확인:
         예: vendor/ 안에 프로젝트 자체 코드가 있으면 (monorepo vendor 패턴) 과다 제외
      3. 제외 후 남은 소스 파일 수가 V5의 기대치와 현저히 다르면 FAIL
    on_fail: |
      과다 제외 의심 디렉터리를 제외 목록에서 복원하고 Recon 재수행.
      복원 불가 시 exclusion_overrides 필드에 사유 기록.

  V7_Empty_Result_Gate:
    check: "Recon 핵심 필드가 빈 값이 아닌가?"
    method: |
      아래 필드 중 하나라도 빈 값(null, empty, 0)이면 FAIL:
      - Language
      - Framework (unknown 허용, empty 불가)
      - Entry Points (0이면 FAIL)
      - Active Domains (최소 1개)
    on_fail: |
      Phase 0.5 진입 차단.
      "⛔ Recon 결과가 불완전합니다. 대상 경로와 프로젝트 구조를 확인하세요."
      target_source_path, 실행된 Glob/Grep 패턴, 결과를 사용자에게 보고.

Validation_Output:
  형식: |
    Recon 출력 말미에 검증 결과 섹션 추가:

    ## Recon Self-Validation
    | Check | Result | Detail |
    |-------|--------|--------|
    | V1 Workspace Boundary | PASS/FAIL | ... |
    | V2 AST Parse Coverage | PASS/WARN/FAIL/SKIP | 실패율 N%, 실패 파일 수 |
    | V3 Entry Point Completeness | PASS/WARN | 발견 N / 기대 M |
    | V4 Language/Framework | PASS/WARN | ... |
    | V5 Scale Metrics | PASS | files: N, LOC: ~M, subprojects: K |
    | V6 Exclusion Audit | PASS/WARN | 제외 디렉터리 N개, 복원 M개 |
    | V7 Empty Result Gate | PASS/FAIL | ... |

  차단_조건: "V1 FAIL 또는 V7 FAIL → Phase 0.5 진입 불가"
  경고_조건: "V2-V6 WARN/FAIL → 기록 후 진행 (하류 Phase에서 보완 탐색)"
```
