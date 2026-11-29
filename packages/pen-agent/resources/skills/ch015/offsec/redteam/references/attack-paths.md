> 로드 시점: Phase 2, MITRE ATT&CK 경로 구성. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 2: MITRE ATT&CK 매핑 공격 경로 분석

발견된 공격 표면을 MITRE ATT&CK 전술(Tactic)에 매핑합니다.

```yaml
MITRE_ATT&CK_매핑:
  TA0001_Initial_Access:
    - "공개 API 엔드포인트를 통한 초기 접근"
    - "CI/CD 파이프라인 타협"
    - "공급망 공격 (의존성 변조)"
    - "환경 변수/시크릿 유출"

  TA0003_Persistence:
    - "서비스 어카운트/API 키 장기 유지"
    - "CI/CD 파이프라인에 백도어 주입"
    - "Docker 이미지 변조"

  TA0004_Privilege_Escalation:
    - "IAM 역할 가정 (assume-role)"
    - "Kubernetes RBAC 에스컬레이션"
    - "컨테이너 탈출"
    - "DB 특권 함수 실행"

  TA0005_Defense_Evasion:
    - "로깅 비활성화/우회"
    - "감사 로그 변조"
    - "CloudTrail 로그 S3 버킷 삭제 권한 오남용"
    - "GuardDuty 비활성 region에서 활동 (탐지 사각지대)"
    - "Falco/EDR 룰 예외 처리 악용"
    - "컨테이너 ephemeral FS에 아티팩트 저장 후 재시작으로 삭제"

  TA0006_Credential_Access:
    - "하드코딩 시크릿 추출"
    - "환경 변수에서 API 키 탈취"
    - "Docker/CI 로그에서 시크릿 유출"

  TA0007_Discovery:
    - "내부 서비스 열거"
    - "API 엔드포인트 열거"

  TA0008_Lateral_Movement:
    - "서비스 간 인증 토큰 재사용"
    - "내부 네트워크 피봇"

  TA0009_Collection:
    - "DB 대량 데이터 추출"
    - "Storage/S3 버킷 데이터 접근"

  TA0010_Exfiltration:
    - "외부 API를 통한 데이터 유출"

  TA0040_Impact:
    - "서비스 거부 (리소스 소진)"
    - "데이터 파괴/변조"
```

### 공격 경로 구성

```yaml
공격_경로_분석:
  1_진입점_식별: "MITRE TA0001 후보 중 실현 가능한 진입점"
  2_수평_이동: "진입 후 TA0007/TA0008 기반 이동 경로"
  3_권한_상승: "TA0004 기반 상위 권한 획득 경로"
  4_목표_달성: "TA0009/TA0010/TA0040 기반 최종 영향"
  5_Kill_Chain: "진입 → 이동 → 상승 → 달성 전체 경로 시각화"
```

---

