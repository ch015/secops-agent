> 로드 시점: Phase 6 및 보고서, Detection Signals/SOC 권고. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 6: Detection Engineering Signals (P3-2 Purple Team 산출물)

> Red Team 산출물에 **Detection Signals 섹션을 필수 포함**한다.
> 목적: SOC/Detection Engineer가 이 공격이 실행되었을 때 어떤 로그·시그니처가
> 남는지, 현재 SIEM/EDR 룰로 탐지 가능한지, 탐지 갭을 어떻게 메울지 알 수 있도록 한다.

### Detection_Signals_Schema

```yaml
Finding_Detection_Appendix:
  # 각 Kill Chain / Finding 엔트리에 추가로 부가되는 섹션
  attack_artifacts:
    - type: "process_exec | file_write | network_conn | api_call | auth_event"
      detail: "구체적 아티팩트 예시 (예: /usr/bin/runc -v 실행)"
      host_visibility: "kernel | user | none"

  log_sources:
    - "CloudTrail: <eventName>, <resource>"
    - "Kubernetes audit log: <verb>, <resource>, <subject>"
    - "EDR/Falco: <rule_name>"
    - "WAF access log: <pattern>"
    - "application audit: <event>"

  detection_queries:
    splunk: |
      index=cloudtrail eventName=AssumeRole userIdentity.type=AssumedRole ...
    elastic: |
      event.dataset:aws.cloudtrail AND event.action:AssumeRole AND ...
    sigma_rule_id: "proc_creation_lnx_susp_runc_override"

  known_edr_coverage:
    - vendor: "Falco"
      rule: "Mount Launched in Privileged Container"
      coverage: "Effective | Partial | None"
    - vendor: "Datadog Cloud Workload Security"
      coverage: "Partial — hostpath mount detection but not follow-on exploit"

  evasion_considerations:
    # 공격자 관점 — 어떻게 하면 위 탐지를 회피할 수 있는가?
    # 목적은 evasion 가이드가 아니라 SOC가 회피 시도도 탐지할 수 있게 신호 설계.
    - "로그 소스 자체를 비활성화하는 사전 액션 (GuardDuty disable)"
    - "로그 export 후 S3 삭제"
    - "공격을 GuardDuty 비활성 region에서 수행"

  soc_action_recommendations:
    - "AssumeRole 이벤트 중 cross-account + unusual source IP 알람"
    - "GuardDuty 비활성/삭제 이벤트에 즉시 페이지"
    - "runc 실행 자체를 컨테이너 내부에서 차단 (seccomp)"

  detection_gap:
    # 현재 조직이 보유한 검출 스택으로 탐지 불가능한 단계
    - stage: "Initial Access via SSRF"
      gap: "WAF에서 169.254.169.254 블록은 하되 DNS rebinding은 미탐"
      recommendation: "DNS resolve 결과 로깅 + private IP egress 모니터링"
```

### Purple Team 보고서 템플릿 적용 규칙

```yaml
Report_Template_Rule:
  - "06b_redteam_result.md의 각 Kill Chain 항목에 'Detection Signals' 하위섹션 필수"
  - "Finding별 SOC Action Recommendations를 Jira 'detection-eng' 라벨로 티켓 생성 가능한 형태로 명시"
  - "기존 탐지로 커버되지 않는 단계(detection_gap)는 HIGH 우선순위로 별도 목록화"
```

