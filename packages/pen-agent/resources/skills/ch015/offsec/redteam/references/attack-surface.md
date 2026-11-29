> 로드 시점: Phase 1, AS1~AS5 공격 표면/격리 경계. [진입점](../SKILL.md)의 필수 규칙을 함께 적용한다.
> 비링크 자산 경로는 기존 CH015/스킬 루트 기준이며 이 참조 디렉토리 기준이 아니다.

## Phase 1: 공격 표면 식별 (Attack Surface Mapping)

각 공격 표면 영역은 **방법론 기반**으로 분석됩니다.
아래 점검 항목은 대표 예시이며, AI가 감지된 인프라에 맞게 자율적으로 확장합니다.

### AS1. 컨테이너/런타임 보안

```yaml
Core_Questions:
  - "컨테이너가 최소 권한 원칙을 따르는가?"
  - "컨테이너 레이어에 민감 정보가 포함되는가?"
  - "컨테이너 간 네트워크 격리가 적절한가?"
  - "컨테이너 이스케이프의 전제조건(CAP, 커널 버전, 소켓 마운트)이 갖춰져 있는가?"

Representative_Items:
  AS1-001: "컨테이너에서 root 사용자로 실행"
  AS1-002: "베이스 이미지 버전 고정 미적용"
  AS1-003: "불필요한 패키지/도구 설치"
  AS1-004: "시크릿이 Docker 레이어에 포함"
  AS1-005: "HEALTHCHECK 미설정"
  AS1-006: "네트워크 격리 미설정"
  AS1-007: "privileged 모드 또는 과도한 capabilities"
  AS1-008: "호스트 경로 직접 마운트"
  AS1-009: "docker.sock / containerd.sock / cri.sock 마운트"
  AS1-010: "IMDSv1 허용 또는 hop-limit > 1 (컨테이너에서 IMDS 접근 가능)"
  AS1-011: "automountServiceAccountToken: true + 광범위 RBAC (K8s)"
  AS1-012: "hostPath: / 또는 /etc, /var/lib/kubelet 마운트"
  AS1-013: "seccomp=Unconfined / AppArmor=unconfined"
  AS1-014: "runc/containerd 취약 버전 (CVE-2024-21626, CVE-2019-5736)"
  AS1-015: "커널 취약점 노출 (DirtyPipe 범위: 5.8 ≤ ver < 5.16.11)"

Escape_Precondition_Matrix:
  # 각 이스케이프 프리미티브의 필요조건을 명시 — Finding 작성 시 모두 Observed 필수
  cgroup_v1_release_agent:
    requires: ["CAP_SYS_ADMIN", "cgroup v1 (no unified)", "Linux < 5.8 or fallback"]
  dirtypipe_lpe:
    requires: ["Linux 5.8 ≤ ver < 5.16.11 / 5.15.25 / 5.10.102"]
  runc_leaky_handle:
    requires: ["runc < 1.1.12"]
  hostpath_root:
    requires: ["hostPath: / mount"]
  docker_sock:
    requires: ["/var/run/docker.sock mount"]

Representative_Anti_Patterns:
  - "root 사용자로 실행 → 컨테이너 탈출 시 호스트 접근"
  - "시크릿이 Docker 빌드 레이어에 포함 → 이미지 접근자 전원에게 노출"
  - "IMDSv1 + 애플리케이션 SSRF → IAM Role 탈취 (cloud-aws.md 참조)"
  - "hostPath / 마운트 + 비root 컨테이너 → 여전히 /etc/shadow 읽기 가능"
  - "CAP_SYS_ADMIN 부여된 비root 컨테이너 → cgroup release_agent 이스케이프"

Representative_Healthy_Patterns:
  - "비root 사용자 + 최소 capabilities"
  - "multi-stage 빌드 + 시크릿은 런타임 환경변수로 주입"
  - "IMDSv2 강제 + hop-limit = 1"
  - "automountServiceAccountToken: false"
  - "seccomp RuntimeDefault + read-only rootfs"

Deep_Reference:
  aws: knowledge-base/tier2-overlays/cloud-aws.md
  k8s: knowledge-base/tier2-overlays/cloud-k8s.md
```

### AS2. CI/CD 파이프라인 보안

```yaml
Core_Questions:
  - "CI/CD 파이프라인이 공급망 공격에 취약한가?"
  - "시크릿이 빌드/배포 과정에서 안전하게 관리되는가?"
  - "제3자 코드가 파이프라인에서 실행될 때 권한 범위가 적절한가?"

Representative_Items:
  AS2-001: "CI/CD 시크릿 안전 주입 여부"
  AS2-002: "제3자 Action/플러그인 핀 고정 (SHA 또는 특정 버전)"
  AS2-003: "빌드 아티팩트에 시크릿 포함 여부"
  AS2-004: "PR 기반 CI에서 write 권한 범위"
  AS2-005: "Self-hosted runner 격리 수준"
  AS2-006: "배포 파이프라인 환경 분리"
  AS2-007: "아티팩트 서명/무결성 검증"
  AS2-008: "CI/CD → Vault 연동 시 토큰 노출 여부 (로그, 환경변수 마스킹)"
  AS2-009: "CI/CD → EKS 배포 시 kubeconfig/IAM 인증 방식"

Representative_Anti_Patterns:
  - "제3자 Action이 SHA 고정 없이 최신 버전 사용 → 공급망 공격"
  - "PR CI가 write 권한 → 악의적 PR로 코드 변경"
  - "Vault 토큰이 CI 로그에 마스킹 없이 노출 → 인프라 전체 접근"
  - "kubeconfig가 Actions secret에 평문 저장 → 클러스터 접근"

Representative_Healthy_Patterns:
  - "모든 Action SHA 고정 + 정기 업데이트"
  - "PR CI는 read-only, merge 후에만 배포"
  - "Vault 토큰은 OIDC 또는 GitHub OIDC로 단기 발급"
  - "EKS 배포는 IAM Roles for Service Accounts(IRSA)로 인증"
```

### AS3. 클라우드/IaC 보안

```yaml
Core_Questions:
  - "클라우드 리소스가 최소 권한 원칙을 따르는가?"
  - "데이터가 전송 중/저장 시 암호화되는가?"
  - "외부 접근이 필요한 리소스만 공개되는가?"

Representative_Items:
  AS3-001: "IAM 역할 최소 권한 원칙"
  AS3-002: "Storage 버킷 공개 접근"
  AS3-003: "Security Group/방화벽 규칙 (0.0.0.0/0 인바운드)"
  AS3-004: "데이터베이스 공개 접근"
  AS3-005: "암호화 at-rest / in-transit"
  AS3-006: "로깅/모니터링 활성화"
  AS3-007: "Terraform state 파일 보안"
  AS3-008: "서버리스 함수 실행 시간/메모리 제한"

Representative_Anti_Patterns:
  - "IAM 역할에 * 와일드카드 권한 → 전체 리소스 접근"
  - "데이터베이스 공개 엔드포인트 → 직접 접근 가능"

Representative_Healthy_Patterns:
  - "IAM 역할별 최소 필요 권한만 명시"
  - "데이터베이스는 VPC 내부에서만 접근"
```

### AS4. Kubernetes 보안 (해당 시)

```yaml
Core_Questions:
  - "클러스터 접근 제어가 최소 권한을 따르는가?"
  - "Pod 간 네트워크 격리가 적절한가?"
  - "시크릿이 안전하게 관리되는가?"

Representative_Items:
  AS4-001: "RBAC 최소 권한 (ClusterRole vs Role)"
  AS4-002: "NetworkPolicy 존재 및 격리 수준"
  AS4-003: "PodSecurityPolicy/PodSecurityStandard"
  AS4-004: "시크릿 암호화 (etcd encryption)"
  AS4-005: "서비스 어카운트 토큰 자동 마운트 비활성화"
  AS4-006: "이미지 풀 정책"
  AS4-007: "리소스 Limits/Requests 설정"
```

### AS5. 의존성/공급망 보안

```yaml
Core_Questions:
  - "의존성의 무결성이 보장되는가?"
  - "알려진 취약점이 있는 의존성이 있는가?"
  - "빌드 시 실행되는 스크립트가 안전한가?"

Representative_Items:
  AS5-001: "lock 파일 무결성"
  AS5-002: "알려진 CVE 의존성"
  AS5-003: "의존성 미러/프록시 사용 여부"
  AS5-004: "postinstall/pre-build 스크립트 점검"
  AS5-005: "의존성 자동 업데이트 설정"
```

---

