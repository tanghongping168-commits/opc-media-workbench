# 部署与发布验证

当前部署形态为单个所有者、一台机器上的 Web 服务和 worker，以及一个 PostgreSQL 实例。播放令牌、预览授权和登录限流保存在进程内，多实例扩容前需要将这些状态迁移到共享存储。抖音和 B站连接窗口在运行服务器的电脑上打开。

## 发布前检查

本次验证使用 Node.js 24.22.3 和 PostgreSQL 18.7。启动测试数据库后依次运行这些检查。

```powershell
npm ci --include=dev
npm run db:generate
npm run lint
npm run test:unit
npm run test:integration
npm run build
npm run typecheck
npm run test:release
npm run test:release -- --https-proxy
npm audit --audit-level=moderate
```

`test:integration` 和 `test:release` 通过本机 PostgreSQL 自动新建独立测试库，需要建库权限。发布冒烟检查启动实际生产 Web 服务和 worker，覆盖登录、退出、Cookie、页面渲染、文章状态、安全响应头、写请求来源校验和队列重投。成功后停止进程并删除测试库。失败时保留测试库用于诊断。带 `--browser` 参数运行 `test:release` 会在同一个测试环境继续开放浏览器验收，测试账号是 `release_smoke`，密码是脚本中 `interactive` 分支使用的一次性测试夹具值。

验收 Web 服务和 worker 使用独立的 `OPC_STATE_DIR`，与实际工作台的平台凭据、浏览器会话缓存和转录配置隔离。普通运行默认使用项目的 `.local`。

`--https-proxy` 会生成只供本次测试客户端信任的临时证书，验证 HTTPS 会话 Cookie、代理覆盖客户端地址、跨站写入拦截和第 6 次登录返回 429。该模式使用回环地址上的测试代理，无需修改系统证书信任。若 OpenSSL 不在 PATH，可通过 `OPC_TEST_OPENSSL` 指定程序路径。不能与 `--browser` 一起使用。

GitHub Actions 配置在 `.github/workflows/quality.yml`，使用一次性 PostgreSQL 服务执行以上检查。首次推送后的实际 CI 结果属于发布验证的一部分。

生产构建显式使用 Webpack。该项目的动态本地路径会使 Turbopack 递归扫描备份目录，可能遇到访问错误；不要通过开放备份目录权限来绕过。构建进程数限制为 2，避免在内存有限的电脑上同时启动大量构建子进程。

## 配置与密钥

- 本机地址可用 `BETTER_AUTH_URL=http://127.0.0.1:3000`。非本机地址必须为 HTTPS，且只能包含协议、域名和端口。浏览器访问地址必须与此配置一致。
- `BETTER_AUTH_SECRET` 必须为至少 32 字符的随机密钥。可用 `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"` 在管理员终端生成，再写入私有配置。应用拒绝示例占位符和缺失密钥。
- Cookie 的 Secure 属性随配置的 HTTPS 启用，本机生产构建可继续通过 HTTP 登录。
- `npm start` 默认仅监听 `127.0.0.1`。可信代理模式要求启动器使用回环地址。通过进程管理器注入数据库地址、认证地址和密钥。
- 构建准备脚本会移除 standalone 内被复制的 `.env*`、`.local` 和 `.git`。应从本次干净构建分发。从完整项目启动会读取项目私有 `.env`，直接运行 standalone 时通过进程环境注入密钥。
- `npm start` 会验证构建准备标记、锁文件指纹和打包的 Next.js 版本。依赖变更后需要重新构建，生产启动器也会拒绝携带私有文件的包。使用独立的 `OPC_BUILD_DIR` 和 `OPC_ACTIVATE_BUILD=0` 可以先做候选包验收。
- `.local` 包含数据库位置、平台 Cookie、账号文件及缓存，不能当静态资源发布，不能打入部署包。备份和配置文件应只允许运行账号及管理员访问。

## 公网服务边界

应用统一限制 JSON 请求体为 512,000 字节，读取超时 15 秒，登录接口也受此限制。写请求的 `Origin` 必须与 `BETTER_AUTH_URL` 一致，脚本调用也需要显式传入。私有响应默认不可缓存，已有的显式浏览器私有缓存继续适用于媒体等资源。每条登录路径每分钟允许 5 次请求，默认共用一个本机请求桶。启用下方可信代理配置后，应用按代理确认的客户端 IP 分桶。

公网上线需要通过 HTTPS 反向代理限制请求体、慢连接及请求速率。仅在后端由同机可信代理访问时设置 `OPC_TRUSTED_PROXY=1`，代理必须覆盖 `X-OPC-Client-IP`。数据库保持在私有网络。媒体链接含短期令牌，访问日志应省略查询参数。

在 Nginx 的 `http` 块定义日志格式和限流区，并把服务配置放入已配置证书的 HTTPS `server` 块。

```nginx
# http 块
log_format opc_path_only '$remote_addr [$time_local] "$request_method $uri" $status $body_bytes_sent';
limit_req_zone $binary_remote_addr zone=opc_auth:10m rate=5r/m;

# HTTPS server 块
access_log logs/opc-access.log opc_path_only;
client_max_body_size 500k;
client_body_timeout 15s;
client_header_timeout 15s;
proxy_set_header Host $http_host;
proxy_set_header X-Forwarded-Host $http_host;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Forwarded-For $remote_addr;
proxy_set_header X-OPC-Client-IP $remote_addr;

location ~ ^/api/auth/sign-in/(email|username)$ {
    limit_req zone=opc_auth burst=5 nodelay;
    limit_req_status 429;
    proxy_pass http://127.0.0.1:3000;
}

location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_buffering off;
}
```

代理前还有 CDN 或负载均衡器时，先在目标环境配置可信来源并验证 `$remote_addr` 确实是客户端地址。验收生产配置时同时检查 Nginx 错误日志与上游日志的访问权限，避免外泄未脱敏的请求信息。

应用响应头防止嵌入劫持、MIME 嗅探、恶意 base/object 和跨站表单提交。当前 CSP 没有限制 `script-src`；严格脚本策略需要为 Next.js、主题初始化脚本和 YouTube 播放器加入 nonce 后单独进行浏览器兼容性验收。

## Web 版本切换与回滚

每次候选构建使用独立目录。下列 PowerShell 示例先验收候选包，再将它选为下次启动的默认版本。

```powershell
$env:OPC_BUILD_DIR = '.next-release-example'
$env:OPC_ACTIVATE_BUILD = '0'
npm run build
npm run test:release -- --https-proxy
Remove-Item Env:OPC_BUILD_DIR, Env:OPC_ACTIVATE_BUILD
npm run release:status
npm run release:activate -- .next-release-example
```

通过进程管理器重启 Web 后运行 `npm run health:check`。需要回退时执行 `npm run release:rollback`，再重启 Web 并复查健康状态。回退使用上一个已准备且锁文件一致的 Web 包。若发布涉及依赖、数据库结构或 worker 变更，先确认它们与回退版本兼容，或使用发布前保留的完整版本与数据库备份。运行 Web 的进程环境应清除 `OPC_BUILD_DIR`，以便启动器读取本地版本记录。

## 数据、恢复和运行维护

先用 `npm run db:backup` 保存数据库快照，并另行保护认证密钥、平台连接状态及其他外部文件。`npm run db:restore -- <备份目录>` 创建新数据库并核对清单，暂停来源、取消未完成任务及撤销登录会话；不会改写原数据库。确认恢复结果后才切换 `DATABASE_URL`。上线前应在实际目标环境完成一次恢复演练。

应用、worker 和 PostgreSQL 都需要进程管理器托管并设置自动恢复，后台采集由 worker 运行。使用与服务一致的 `DATABASE_URL`、`PORT`、`OPC_HOST` 和 `OPC_STATE_DIR` 定期执行 `npm run health:check`。命令输出一行 JSON，Web 或数据库检查失败、worker 心跳超过 90 秒、普通队列任务逾期超过 10 分钟时返回退出码 1。输出还涵盖排队总数和最近一小时失败数。部署时由监控系统接收结果，并配置磁盘、备份和进程退出告警。

目标机器的容量、告警投递、公网 TLS 和代理配置需要在实际主机验证。平台扫码需要可打开连接窗口的桌面环境，画质、评论和转录需要使用实际目标环境下的平台账号验收。
