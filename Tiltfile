# make dev → tilt up. 서비스마다 이미지 빌드 + 공통 Helm chart 배포(docs/operations.md "개발 루프").
# kubeconfig는 레포 .host/kubeconfig, context k3d-seatline 만 허용.
allow_k8s_contexts('k3d-seatline')
default_registry('localhost:5001', host_from_cluster='k3d-seatline-registry:5001')

GO = ['event-catalog', 'queue', 'reservation', 'mock-pg', 'expiry-worker']
NODE = ['user', 'payment', 'notification']
PY = ['analytics']

profile = str(local('. .host/host.env && echo $MEM_PROFILE', quiet=True)).strip()
port = str(local('. .host/host.env && echo ${HTTP_PORT:-80}', quiet=True)).strip()
base_url = 'http://localhost' if port == '80' else 'http://localhost:' + port

def deploy(svc, image):
    values = ['deploy/values/values-%s.yaml' % svc]
    if profile == 'lite':
        values.append('deploy/values/profile-lite.yaml')
    sets = ['image.repository=' + image, 'image.tag=tilt', 'migration.enabled=false']
    if base_url != 'http://localhost':  # 80번 포트를 못 쓰면 결제 후 돌아올 주소도 그 포트로
        if svc in ['payment', 'notification']:
            sets.append('env.PUBLIC_BASE_URL=' + base_url)
        if svc == 'mock-pg':
            sets.append('env.ALLOWED_REDIRECT_ORIGINS=' + base_url)
    k8s_yaml(helm('deploy/charts/service', name=svc, namespace='seatline', values=values, set=sets))
    k8s_resource(svc, labels=['seatline'])

for svc in GO:
    if os.path.exists('services/%s' % svc):
        # Go: 레포 루트 컨텍스트(공통 모듈 libs/go/kit), 변경 시 재빌드
        docker_build('seatline/' + svc, '.', dockerfile='services/%s/Dockerfile' % svc,
                     only=['libs/go/kit', 'services/%s' % svc])
        deploy(svc, 'seatline/' + svc)

for svc in NODE + PY:
    d = 'services/%s' % svc
    if os.path.exists(d):
        # Node·Python: 소스 동기화 후 컨테이너 재시작은 컴파일 단계가 있어 재빌드로 대신한다
        docker_build('seatline/' + svc, d, ignore=['node_modules', 'dist', 'test', '.venv'])
        deploy(svc, 'seatline/' + svc)

if os.path.exists('web'):
    # web: next dev 대신 프로덕션 빌드 이미지(라우팅·헤더를 실제와 같게)
    docker_build('seatline/web', 'web', ignore=['node_modules', '.next', 'e2e'])
    deploy('web', 'seatline/web')
