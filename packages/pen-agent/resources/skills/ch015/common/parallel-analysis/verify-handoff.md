> 로드 시점: Phase 4, R0.5-first 봉인 규칙으로 Verify 연계. [진입점](../parallel-analysis.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 4: Verify 연계

설치형 native 실행은 [공통 실행 계약](../../../../scripts/install/native-execution.md)을 따른다.
아래 model routing 예시는 legacy 전용이다. 현재 호스트 모델을 inherit하며 R0.5는
초안 → finalize-autonomous → 해당 round/group 완료 게이트 후에만 봉인을 해제한다.

Parallel_Flow 완료 후 Standard_Flow의 Verify 단계에 연결하는 절차입니다.

```yaml
Phase_4_Verify_연계:
  설명: |
    Parallel_Flow는 Standard_Flow의 VA 단계를 대체한다.
    교차 검증(Phase_2) + 통합(Phase_3) 완료 후,
    통합 보고서를 기반으로 Verify를 실행한다.
  execution: |
    # model 규칙: agentModel.costOptimized=true일 때만 routing.* 값을 사용한다.
    #            costOptimized=false면 routing을 무시하고 agentModel.default로 실행한다.
    Agent({
      subagent_type: "verifier",
      model: config.agentModel.routing.tier1_verify,
      prompt: "Parallel Analysis 통합 보고서 검증\n
               target: {project_root}\n
               engagement_dir: {dir}\n
               지시: Verifier는 R0.5 Autonomous Discovery를 먼저 수행하고\n
               {engagement_dir}/02a_verify_autonomous-{round}.md 완료 게이트 통과 후에만\n
               통합 보고서와 Unit 보고서 경로를 확인하고 Read할 수 있다\n
               (skills/ch015/common/offsec-lead/verify.md Phase_2_Verify와 동일 규칙).\n
               이후 Verifier 진입점의 단계별 참조를 읽고 R1-Unified → R2-Analysis(R2/R3/R3.5) → R4-GapDiff → R5를 모두 수행한다.",
      description: "Parallel Verify"
    })
    초기 프롬프트에는 봉인 경로를 넣지 않는다. 정확한 Unit 보고서 목록과
    교차 검증 결과 경로는 R0.5 완료 게이트 통과 후 같은 Verifier에 전달한다.
  va_report_path: |
    00_parallel_synthesis.md를 R0.5 게이트 통과 후 주 검증 대상으로 사용한다.
    Verifier는 R0.5(Autonomous Discovery) 완료 + 02a_verify_autonomous-{round}.md
    완료 게이트 통과 후에만 봉인 경로를 Read할 수 있다 (Verifier Invariants I1/I2).
    R0.5 완료 후, 필요 시 Unit별 상세 보고서({unit_id}_va_result.md)를
    Read하여 개별 Finding 증거를 검증할 수 있다.
  후속: |
    Verify 완료 후 Pentest/Red Team은 Standard_Flow와 동일하게 연계.
```
