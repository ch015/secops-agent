> 로드 시점: Phase 4.6, VA Pending_Verification.REDTEAM 수신 시. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 4.6: VA 에스컬레이션 인프라 검증 (VA Escalation Infrastructure Verify)

> VA에서 Unverifiable_Infra (verification_target: REDTEAM)로 분류된 보상 제어를
> 설정 파일/IaC/컨테이너 설정에서 검증하여 VA Finding의 심각도를 재조정합니다.

```yaml
VA_Escalation_Verify:
  조건: |
    offsec-lead로부터 Pending_Verification.REDTEAM 목록을 수신한 경우에만 실행.
    CISO 지시에 Red Team이 포함되어 있어야 한다.

  목적: |
    VA 코드 분석에서 "인프라 레벨이라 확인 불가"로 판정된 보상 제어를
    설정 파일/IaC/Dockerfile 등에서 실제 적용 여부를 검증하여 FP를 줄인다.
    Red Team의 인프라 분석 역량(AS1-AS5)을 활용한다.

  입력: |
    Pending_Verification.REDTEAM 목록:
      - finding_id, control, expected_test

  검증_절차:
    Step_1_설정_파일_탐색: |
      VA가 전달한 보상 제어 유형에 따라 관련 설정 파일을 탐색한다:
      - 네트워크 격리 → docker-compose.yml 네트워크 설정, K8s NetworkPolicy, Terraform Security Group
      - 컨테이너 보안 → Dockerfile (USER, capabilities), compose (security_opt, read_only)
      - TEE/Enclave → enclave 설정 파일, VSOCK 설정
      - 시크릿 관리 → CI/CD 설정, .env 추적 여부, 시크릿 매니저 연동
      - 볼륨 접근 제어 → compose volumes (read-only 플래그), K8s PVC 설정
      - Vault 시크릿 주입 → Vault Agent annotation, SA 바운딩, 코드 내 Vault 클라이언트 호출
      주의: 레포 내 config 파일(config.toml, .env.example 등)이 샘플 데이터인 경우,
      실제 시크릿 주입 경로(Vault, SSM 등)를 코드에서 추적하여 판단한다.
      샘플 데이터를 실제 시크릿 노출로 오판하지 않는다.

    Step_2_유효성_검증: |
      compensating-control.md의 5개 질문을 설정 파일 기반으로 실행한다:
      - 범위: 이 보상 제어가 해당 서비스/컨테이너에 실제 적용되는가?
      - 정밀도: 이 설정이 해당 위협 벡터를 차단하는가?
      - 우회가능성: 설정 자체를 우회할 경로가 있는가?
      - 완전성: 모든 관련 서비스/컨테이너에 일관 적용되는가?
      - 독립성: 원본 취약점과 같은 설정 누락을 공유하지 않는가?

    Step_3_Kill_Chain_연계: |
      보상 제어가 유효한 경우, 기존 Red Team Kill Chain에서
      해당 보상 제어가 차단하는 단계를 표시한다.
      Kill Chain이 완성되지 않으면 실현 가능성을 THEORETICAL로 하향.

  판정:
    Effective_Complete:
      조건: "5개 질문 모두 설정에서 확인 + 항목당 Observed 증거 2개 이상 (예: IaC + 배포 설정)"
      영향: "VA Finding 심각도 1단계 하향 근거"
      기록: "보상 제어를 Unverifiable → Effective_Complete로 재분류"

    Effective_Narrow:
      조건: "5개 질문 통과하나 증거가 1개뿐이거나 scope/환경이 제한적 (config-dependent 포함)"
      영향: "심각도 0.5단계 하향 + narrow/config-dependent 태그 (compensating-control.md Step 4)"
      기록: "보상 제어를 Unverifiable → Effective_Narrow로 재분류 + 제약 조건 명시"

    Partial:
      조건: "일부 질문 통과 + 나머지 설정에서 미확인"
      영향: "심각도 유지 (보수적)"
      기록: "보상 제어를 Unverifiable → Partial로 재분류 + 미확인 항목 명시"

    Ineffective:
      조건: "설정에서 보상 제어가 미적용 또는 우회 가능 확인"
      영향: "심각도 유지"
      기록: "보상 제어를 Unverifiable → Ineffective로 재분류"

    Unverifiable_External:
      조건: "설정 파일에서도 확인 불가 — 클라우드 콘솔/물리 환경만 가능"
      영향: "심각도 유지, Unverifiable_External로 재분류"
      기록: "운영 환경 직접 확인 필요로 최종 보고서에 기록"

  결과_기록: |
    VA Finding 원본의 Compensating_Controls 레코드를 업데이트:
    - coverage: Unverifiable → Effective_Complete|Effective_Narrow/Partial/Ineffective/Unverifiable_External
    - verification_target: REDTEAM → REDTEAM_VERIFIED
    - infra_evidence: "[설정 파일 경로:라인 + 설정 내용]"

  결과_출력: |
    검증 결과를 구조화하여 기록:
    ┌────────────────────────────────────────────────────────────┐
    │ INFRA VERIFICATION RESULT                                  │
    ├──────────────┬─────────────────────────────────────────────┤
    │ VA Finding   │ F-XXX                                       │
    │ 보상 제어     │ [보상 제어 설명]                               │
    │ 검증 대상     │ [설정 파일 경로]                               │
    │ 5개 질문 결과 │ 범위/정밀도/우회/완전성/독립성                   │
    │ 최종 판정     │ Effective_Complete / Effective_Narrow /       │
    │              │ Partial / Ineffective / External              │
    │ 심각도 조정   │ 변경 없음 / 변경 사유                           │
    └──────────────┴─────────────────────────────────────────────┘
```

---

