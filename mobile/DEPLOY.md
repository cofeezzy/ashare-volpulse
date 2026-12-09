# 香港轻量服务器部署

本教程适用于首次购买服务器、已有本地可用版本的用户。完成后，手机使用独立域名访问；行情采集和数据库都在服务器上运行。

## 1. 购买实例

1. 登录腾讯云，进入“轻量应用服务器 → 新建”，或登录阿里云进入“轻量应用服务器 → 创建实例”。选择“中国香港”，镜像选择操作系统 Ubuntu 24.04 LTS x86_64。查看订单中的公网 IPv4、月流量、带宽、到期续费价及续费方式。套餐起步可考虑 2 核、2 GB 内存、40 GB SSD；这是个人使用的起始估算，容器构建和自选数量会影响内存用量。
2. 首次建议按月购买，先实测香港节点到行情源的连通性和手机访问质量。付款前核对地域及总价。创建完成后记录实例名和公网 IP。
3. 在防火墙页面允许 TCP 22 从自己的公网 IP（单个地址使用 /32）进入。准备域名后允许公网 TCP 80 和 443；应用端口 8788 仅绑定服务器回环地址。确认控制台的网页终端可用，以便自己的公网 IP 变化后恢复 SSH 访问。

购买界面以厂商为准。[腾讯云创建 Linux 实例](https://cloud.tencent.com/document/product/1207/44548) · [阿里云创建 Linux 服务器](https://help.aliyun.com/zh/simple-application-server/getting-started/quickly-create-a-server-using-a-system-image)

## 2. 从 Windows 用 SSH 登录

在 PowerShell 生成一把专用密钥（已有同名文件请选择其他名字）。按提示设置密钥口令。

```powershell
ssh-keygen -t ed25519 -f "$env:USERPROFILE\.ssh\volpulse_hk"
Get-Content "$env:USERPROFILE\.ssh\volpulse_hk.pub"
```

在实例所在地的“SSH 密钥 / 密钥对”页面导入上一命令输出的一行公钥，绑定到实例。按云控制台提示使绑定生效，并在“连接实例”中查看实际登录用户与主机指纹。首次连接时核对指纹，使用控制台显示的用户名替换下面的 USER。私钥文件留在自己的电脑。

```powershell
ssh -i "$env:USERPROFILE\.ssh\volpulse_hk" USER@服务器公网IP
```

出现 Ubuntu shell 提示符后，后续 Linux 命令均在该窗口执行。登录被拒绝时检查用户名、密钥绑定的地域和 22 端口来源规则。[腾讯云密钥说明](https://cloud.tencent.com/document/product/1207/44573) · [阿里云密钥说明](https://help.aliyun.com/zh/simple-application-server/user-guide/manage-key-pairs-linux)

## 3. 安装 Docker 和 Compose

在全新 Ubuntu 24.04 系统上运行以下命令。已有容器业务的机器请先核对 Docker 官方的升级说明。

```bash
sudo apt update
sudo apt install -y ca-certificates curl git openssl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker compose version
```

[Docker 官方 Ubuntu 安装指南](https://docs.docker.com/engine/install/ubuntu/)

## 4. 首次启动与香港出口验收

```bash
git clone --branch codex/mobile-web https://github.com/cofeezzy/ashare-volpulse.git
cd ashare-volpulse/mobile
umask 077
cp .env.example .env
sed -i "s/^ACCESS_PASSWORD=.*/ACCESS_PASSWORD=$(openssl rand -hex 24)/" .env
sudo docker compose up -d --build
sudo docker compose ps
curl -fsS http://127.0.0.1:8788/healthz
sudo docker compose exec market node dist/probe.mjs
```

在私人终端打开 .env 查看登录密码，保存到密码管理器；Web 用户名为 volpulse。若有同花顺 Key，编辑 .env 并再次执行 compose up -d。记录探针返回的来源、交易日、分钟数、两市分项、昨日同期和预测。检查腾讯/新浪的快照日期与两市单位；若有单源失败，在下一交易日上午和下午再次运行，检查首页的来源切换、延迟和缺口。仅健康检查成功尚不能证明行情可用。

暂时没有域名也可用 SSH 隧道从电脑验收。在本地新 PowerShell 窗口运行以下命令，保持窗口打开，然后访问 http://127.0.0.1:18788。

```powershell
ssh -N -L 18788:127.0.0.1:8788 -i "$env:USERPROFILE\.ssh\volpulse_hk" USER@服务器公网IP
```

## 5. 域名与 HTTPS

1. 在域名注册商购买域名或使用已有域名。在 DNS 解析中新建 A 记录，主机记录填 pulse，记录值填服务器公网 IPv4。用 nslookup pulse.你的域名 检查解析结果。
2. 编辑 mobile/.env，添加一行 VOLPULSE_DOMAIN=pulse.你的域名，填完整域名。确认云防火墙与 Ubuntu 防火墙允许 80、443，且端口没有被其他 Web 服务占用。
3. 执行以下命令启动 Caddy 并查看证书签发日志。首次获取证书需要 DNS 解析生效。Caddy 用独立命名卷保存证书并自动续期。

```bash
sudo docker compose --profile https up -d
sudo docker compose logs --tail=80 https
```

手机用蜂窝网络访问自己的 HTTPS 域名，登录后查看市场、指数、自选和复盘。锁屏一段交易时间，再打开对比分时是否继续增长。随后在手机浏览器菜单添加到主屏幕。[Caddy 自动 HTTPS 说明](https://caddyserver.com/docs/automatic-https)

## 6. 重启、升级与备份

market 与 https 服务均配置 unless-stopped。首次部署后从控制台重启一次，SSH 重连后在 mobile 目录执行 sudo docker compose ps，确认服务恢复、历史日期和自选仍在。盘后只有收盘态，盘中再验收实时推送。

升级前于盘后备份 SQLite（短暂停止采集以包含完整 WAL），另行安全备份 .env。以下命令从 mobile 目录执行：

```bash
mkdir -p -m 700 backups
archive="market-$(date +%F-%H%M%S).tar.gz"
sudo docker compose stop market
sudo docker compose run --rm --no-deps -T --entrypoint tar market -C /data -czf - . > "backups/$archive"
sudo docker compose start market
tar -tzf "backups/$archive"
git pull --ff-only
sudo docker compose --profile https up -d --build
sudo docker compose logs --tail=60 market
```

将备份下载到另一台机器。恢复时在新实例完成步骤 1–4，确认使用新建的空数据卷，停 market，通过 `sudo docker compose run --rm --no-deps -T --entrypoint tar market -C /data -xzf - < backups/备份文件名` 解包，再启动服务。磁盘卷与容器生命周期独立；执行 down -v 会删除持久卷。
