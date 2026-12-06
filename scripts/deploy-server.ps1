[CmdletBinding()]
param(
    [switch]$ConfigureOnly,
    [switch]$InitializeOnly,
    [switch]$CheckOnly
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
$script:ProjectRoot = Split-Path -Parent $PSScriptRoot
$script:ConfigPath = Join-Path $script:ProjectRoot 'server-config.json'
$script:InitPath = Join-Path $script:ProjectRoot 'server\init-db.js'
$script:ServerPath = Join-Path $script:ProjectRoot 'server\index.js'
$script:NodeExecutable = $null

# Captured configuration output may contain credentials.
function Invoke-NodeCaptured {
    param([string[]]$Arguments)
    $previousPreference = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        $lines = @(& $script:NodeExecutable @Arguments 2>&1)
        $code = $LASTEXITCODE
    }
    finally {
        $ErrorActionPreference = $previousPreference
    }
    return [pscustomobject]@{
        ExitCode = $code
        Text = (($lines | ForEach-Object { $_.ToString() }) -join [Environment]::NewLine)
    }
}

function Assert-Prerequisites {
    $node = Get-Command 'node.exe' -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -eq $node) {
        throw '未找到 Node.js。请先自行安装 Node.js 22 或更高版本，重新打开窗口；脚本不会自动安装。'
    }
    $script:NodeExecutable = $node.Path
    $version = Invoke-NodeCaptured -Arguments @('--version')
    if ($version.ExitCode -ne 0 -or $version.Text -notmatch '^v(\d+)\.\d+\.\d+\s*$') {
        throw '无法确定 Node.js 版本，请检查 Node.js 安装。'
    }
    if ([int]$Matches[1] -lt 22) {
        throw 'Node.js 版本过低，请自行安装 Node.js 22 或更高版本。'
    }
    foreach ($path in @($script:InitPath, $script:ServerPath)) {
        if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
            throw '服务端文件缺失，请使用完整服务端分发包（需要 server/init-db.js 和 server/index.js）。'
        }
    }
    $dependencyCode = 'try { for (const name of [''express'', ''cookie-parser'', ''mysql2/promise'', ''dotenv'', ''bcryptjs'']) require(name); } catch { process.exitCode = 1; }'
    $dependencies = Invoke-NodeCaptured -Arguments @('-e', $dependencyCode)
    if ($dependencies.ExitCode -ne 0) {
        throw '运行依赖缺失或损坏，请重新解压包含 node_modules 的完整服务端包。脚本不会运行 npm、联网安装或构建。'
    }
    if (-not $ConfigureOnly) {
        $indexPath = Join-Path $script:ProjectRoot 'dist\index.html'
        $assetsPath = Join-Path $script:ProjectRoot 'dist\assets'
        if (-not (Test-Path -LiteralPath $indexPath -PathType Leaf) -or
            -not (Test-Path -LiteralPath $assetsPath -PathType Container)) {
            throw '前端 dist 文件缺失，请重新解压含已构建 dist 的完整服务端包。'
        }
        $javascript = @(Get-ChildItem -LiteralPath $assetsPath -Filter '*.js' -File)
        if ($javascript.Count -eq 0) {
            throw 'dist/assets 中缺少前端运行文件，请使用完整服务端分发包。'
        }
    }
}

function Read-ExistingConfig {
    try {
        $utf8 = New-Object System.Text.UTF8Encoding($false, $true)
        $text = [System.IO.File]::ReadAllText($script:ConfigPath, $utf8)
        $config = ConvertFrom-Json -InputObject $text -ErrorAction Stop
        if ($null -eq $config -or $config -isnot [pscustomobject] -or
            $null -eq $config.PSObject.Properties['mysql'] -or
            $config.mysql -isnot [pscustomobject] -or
            $null -eq $config.PSObject.Properties['port']) {
            throw 'Invalid configuration shape'
        }
        foreach ($name in @('host', 'port', 'database', 'user', 'password')) {
            if ($null -eq $config.mysql.PSObject.Properties[$name]) {
                throw 'Missing configuration field'
            }
        }
        foreach ($name in @('host', 'database', 'user', 'password')) {
            if ($config.mysql.$name -isnot [string]) {
                throw 'Invalid configuration field type'
            }
        }
        # Do not display non-string values as prompt defaults: they may contain secrets.
        foreach ($port in @($config.port, $config.mysql.port)) {
            if ($port -isnot [string] -and $port -isnot [ValueType]) {
                throw 'Invalid port field type'
            }
        }
        return $config
    }
    catch {
        throw 'server-config.json 无法解析或结构不完整。原文件未修改；请先修正 JSON（含 mysql 的五个字段及服务 port），不会覆盖损坏配置。'
    }
}

function Get-EffectiveConfig {
    $result = Invoke-NodeCaptured -Arguments @($script:InitPath, '--show-config')
    if ($result.ExitCode -ne 0) {
        throw '无法读取有效配置。请检查 server-config.json 或现有 .env 的 MySQL 配置和端口；为保护密码不显示原始错误。'
    }
    try {
        $config = ConvertFrom-Json -InputObject $result.Text -ErrorAction Stop
        Assert-Config -Config $config
        return $config
    }
    catch {
        throw '有效配置格式或字段不正确，请检查 server-config.json 或 .env；未写入任何配置文件。'
    }
}

function Convert-ValidPort {
    param($Value, [string]$Label)
    $number = 0
    if (($Value -isnot [string] -and $Value -isnot [ValueType]) -or
        [string]$Value -notmatch '^\d{1,5}$' -or
        -not [int]::TryParse([string]$Value, [ref]$number) -or
        $number -lt 1 -or $number -gt 65535) {
        throw ($Label + '必须是 1 至 65535 的整数。')
    }
    return $number
}

function Assert-Config {
    param($Config)
    if ($null -eq $Config -or $Config -isnot [pscustomobject] -or
        $null -eq $Config.PSObject.Properties['mysql'] -or
        $Config.mysql -isnot [pscustomobject] -or
        $null -eq $Config.PSObject.Properties['port']) {
        throw '配置必须包含 mysql 对象和服务 port。'
    }
    foreach ($name in @('host', 'port', 'database', 'user', 'password')) {
        if ($null -eq $Config.mysql.PSObject.Properties[$name]) {
            throw 'MySQL 配置字段不完整。'
        }
    }
    $mysql = $Config.mysql
    if ($mysql.host -isnot [string] -or [string]::IsNullOrWhiteSpace($mysql.host) -or
        $mysql.host.Length -gt 253 -or $mysql.host -cnotmatch '^[A-Za-z0-9_.:\-]+$' -or
        [Uri]::CheckHostName($mysql.host) -eq [UriHostNameType]::Unknown) {
        throw 'MySQL 主机必须为有效主机名、IPv4 或 IPv6 地址，不得包含协议、路径、端口或空白。'
    }
    if ($mysql.database -isnot [string] -or $mysql.database -cnotmatch '^[A-Za-z0-9_]{1,64}$') {
        throw '数据库名只能包含英文字母、数字、下划线，长度为 1 至 64。'
    }
    if ($mysql.database.ToLowerInvariant() -in @('mysql', 'information_schema', 'performance_schema', 'sys')) {
        throw '不能使用 MySQL 系统数据库，请填写拾光待办的业务库名。'
    }
    if ($mysql.user -isnot [string] -or [string]::IsNullOrWhiteSpace($mysql.user) -or
        $mysql.user.Length -gt 128 -or $mysql.user -match '[\x00-\x1f\x7f]') {
        throw 'MySQL 用户名不能为空、不能含控制字符，最长 128 个字符。'
    }
    if ($mysql.password -isnot [string] -or $mysql.password.IndexOf([char]0) -ge 0) {
        throw 'MySQL 密码必须为字符串，不能包含空字符。'
    }
    $null = Convert-ValidPort -Value $mysql.port -Label 'MySQL 端口'
    $null = Convert-ValidPort -Value $Config.port -Label '服务端口'
}

function Read-DefaultField {
    param([string]$Label, [string]$Default)
    $value = Read-Host ($Label + ' [' + $Default + ']（回车保留）')
    if ([string]::IsNullOrEmpty($value)) { return $Default }
    return $value.Trim()
}

function Set-InteractiveConfig {
    if (Test-Path -LiteralPath $script:ConfigPath) {
        $defaults = Read-ExistingConfig
    }
    else {
        $defaults = Get-EffectiveConfig
        Write-Host '尚无 server-config.json，使用现有 .env / 服务默认配置作为表单默认值。'
    }
    Write-Host '配置仅保存到本机 server-config.json，不安装软件、不修改权限或系统设置。'
    Write-Host 'MySQL 必须已自行安装并启动，账号需要创建数据库和表的权限；脚本不会授予权限。'
    $hostValue = Read-DefaultField -Label 'MySQL 主机' -Default $defaults.mysql.host
    $mysqlPort = Read-DefaultField -Label 'MySQL 端口' -Default ([string]$defaults.mysql.port)
    $database = Read-DefaultField -Label '数据库名' -Default $defaults.mysql.database
    $user = Read-DefaultField -Label 'MySQL 用户' -Default $defaults.mysql.user
    $servicePort = Read-DefaultField -Label '本机服务端口' -Default ([string]$defaults.port)
    $password = $defaults.mysql.password
    $securePassword = Read-Host 'MySQL 密码（隐藏输入；回车保留已有密码，无已有密码则为空）' -AsSecureString
    try {
        if ($securePassword.Length -gt 0) {
            $pointer = [IntPtr]::Zero
            try {
                $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
                $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
            }
            finally {
                if ($pointer -ne [IntPtr]::Zero) {
                    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
                }
            }
        }
        elseif (-not [string]::IsNullOrEmpty($password)) {
            $clear = Read-Host '已保留原密码。如需明确清空密码，输入 CLEAR；回车保留'
            if ($clear -ceq 'CLEAR') { $password = '' }
            elseif (-not [string]::IsNullOrEmpty($clear)) {
                throw '清空确认无效，配置未修改。只接受 CLEAR 或回车。'
            }
        }
    }
    finally {
        $securePassword.Dispose()
    }
    $candidate = [pscustomobject]@{
        mysql = [pscustomobject]@{
            host = $hostValue
            port = $mysqlPort
            database = $database
            user = $user
            password = $password
        }
        port = $servicePort
    }
    # Remote-access and WeChat settings are edited by hand; carry them over unchanged.
    foreach ($section in @('network', 'wechat')) {
        if ($null -ne $defaults.PSObject.Properties[$section]) {
            $candidate | Add-Member -NotePropertyName $section -NotePropertyValue $defaults.$section
        }
    }
    Assert-Config -Config $candidate
    $candidate.mysql.port = Convert-ValidPort -Value $candidate.mysql.port -Label 'MySQL 端口'
    $candidate.port = Convert-ValidPort -Value $candidate.port -Label '服务端口'

    # Same-directory temporary file + atomic replacement, without a password backup.
    $temporaryPath = Join-Path $script:ProjectRoot ('.server-config.' + [Guid]::NewGuid().ToString('N') + '.tmp')
    try {
        $json = ConvertTo-Json -InputObject $candidate -Depth 5
        $utf8 = New-Object System.Text.UTF8Encoding($false)
        [System.IO.File]::WriteAllText($temporaryPath, $json + [Environment]::NewLine, $utf8)
        if (Test-Path -LiteralPath $script:ConfigPath -PathType Leaf) {
            # PS 5.1 requires NullString to avoid creating an empty backup path.
            [System.IO.File]::Replace($temporaryPath, $script:ConfigPath, [System.Management.Automation.Language.NullString]::Value)
        }
        else {
            [System.IO.File]::Move($temporaryPath, $script:ConfigPath)
        }
    }
    catch {
        throw '无法安全写入 server-config.json，原配置未主动删除。请检查目录可写性和文件占用；脚本不会修改权限。'
    }
    finally {
        if (Test-Path -LiteralPath $temporaryPath -PathType Leaf) {
            try {
                Remove-Item -LiteralPath $temporaryPath -Force -ErrorAction Stop
            }
            catch {
                Write-Host ('警告：含密码的临时文件无法删除，请自行妥善删除：' + $temporaryPath) -ForegroundColor Yellow
            }
        }
        $password = $null
        $json = $null
    }
    Write-Host '配置已保存（UTF-8，无 BOM），未创建密码备份。配置文件含密码，请勿分享。'
    Write-Host '修改配置后需要自行重启服务；此脚本不会停止已有服务。'
}

function Assert-ServerConfig {
    if (Test-Path -LiteralPath $script:ConfigPath) {
        $config = Read-ExistingConfig
        Assert-Config -Config $config
    }
    $result = Invoke-NodeCaptured -Arguments @($script:InitPath, '--check-config')
    if ($result.ExitCode -ne 0) {
        throw '配置校验失败，请检查 server-config.json 或 .env 的 MySQL 字段及端口。未连接数据库，为保护密码不显示原始错误。'
    }
}

function Test-CompatibleRunningService {
    param($Config)
    $Port = [int]$Config.port
    $network = $null
    if ($null -ne $Config.PSObject.Properties['network']) { $network = $Config.network }
    $secure = $null -ne $network -and $null -ne $network.PSObject.Properties['tls'] -and $null -ne $network.tls
    $scheme = if ($secure) { 'https' } else { 'http' }
    $probeHost = '127.0.0.1'
    $boundAddress = $null
    if ($null -ne $network -and $null -ne $network.PSObject.Properties['host'] -and $network.host -is [string] -and
        [System.Net.IPAddress]::TryParse($network.host, [ref]$boundAddress) -and
        -not $boundAddress.Equals([System.Net.IPAddress]::Any) -and
        -not $boundAddress.Equals([System.Net.IPAddress]::IPv6Any)) {
        $probeHost = $boundAddress.ToString()
        if ($boundAddress.AddressFamily -eq [System.Net.Sockets.AddressFamily]::InterNetworkV6) { $probeHost = '[' + $probeHost + ']' }
    }
    $responded = $false
    $response = $null
    $reader = $null
    try {
        if ($secure) {
            [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12
        }
        $request = [System.Net.HttpWebRequest]::Create(('{0}://{1}:{2}/api/health' -f $scheme, $probeHost, $Port))
        $request.Proxy = $null
        $request.AllowAutoRedirect = $false
        $request.Timeout = 2000
        $request.ReadWriteTimeout = 2000
        # Loopback Host is always accepted by the service, whatever allowedHosts contains.
        $request.Host = '127.0.0.1:' + $Port
        if ($secure) {
            # Local health probe only: the certificate is issued for the public name, not this address.
            $request.ServerCertificateValidationCallback = { $true }
        }
        $response = $request.GetResponse()
        $responded = $true
        $reader = New-Object System.IO.StreamReader($response.GetResponseStream(), [System.Text.Encoding]::UTF8)
        $buffer = New-Object char[] 4097
        $length = $reader.ReadBlock($buffer, 0, $buffer.Length)
        if ([int]$response.StatusCode -eq 200 -and $length -le 4096) {
            $health = ConvertFrom-Json -InputObject (-join $buffer[0..($length - 1)])
            if ($health.ok -is [bool] -and $health.ok -eq $true -and
                $health.service -is [string] -and $health.service -ceq 'shiguang-todo' -and
                ($health.apiVersion -is [int] -or $health.apiVersion -is [long]) -and $health.apiVersion -eq 1) {
                Write-Host ('兼容的拾光服务已在 {0}://{1}:{2} 运行；未初始化数据库，未停止或重启进程。' -f $scheme, $probeHost, $Port)
                return $true
            }
        }
    }
    catch {
        # Never display an unknown service response or exception text.
    }
    finally {
        if ($null -ne $reader) { $reader.Dispose() }
        if ($null -ne $response) { $response.Dispose() }
    }
    try {
        $listeners = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
        $occupied = @($listeners | Where-Object {
            $_.Port -eq $Port -and ($_.Address.Equals([System.Net.IPAddress]::Loopback) -or
                $_.Address.Equals([System.Net.IPAddress]::Any) -or
                $_.Address.Equals([System.Net.IPAddress]::IPv6Any) -or
                ($null -ne $boundAddress -and $_.Address.Equals($boundAddress)))
        }).Count -gt 0
    }
    catch {
        throw '无法检查本机端口状态。未终止任何进程，请自行检查端口占用后重试。'
    }
    if ($responded -or $occupied) {
        throw ('本机端口 {0} 已被非兼容服务占用，或已有服务未能通过 health 检查。请自行确认占用程序，或用配置MySQL.cmd 修改服务端口；不会杀进程。' -f $Port)
    }
    return $false
}

$exitCode = 0
$locationPushed = $false
$originalInputEncoding = [Console]::InputEncoding
$originalOutputEncoding = [Console]::OutputEncoding
$originalPipelineEncoding = $OutputEncoding
try {
    $encoding = New-Object System.Text.UTF8Encoding($false)
    [Console]::InputEncoding = $encoding
    [Console]::OutputEncoding = $encoding
    $OutputEncoding = $encoding
    $modeCount = [int]$ConfigureOnly.IsPresent + [int]$InitializeOnly.IsPresent + [int]$CheckOnly.IsPresent
    if ($modeCount -gt 1) { throw 'ConfigureOnly、InitializeOnly、CheckOnly 不能同时使用。' }
    Push-Location -LiteralPath $script:ProjectRoot
    $locationPushed = $true
    Assert-Prerequisites

    if ($CheckOnly) {
        Assert-ServerConfig
        Write-Host '前置检查通过：Node.js >= 22、运行依赖、dist 和配置有效。未写文件、未连接 MySQL、未启动服务。'
        Write-Host '此检查不确认 MySQL 已安装、正在运行或账号权限；请自行安装并启动 MySQL。'
    }
    elseif ($ConfigureOnly) {
        Set-InteractiveConfig
    }
    else {
        if (-not (Test-Path -LiteralPath $script:ConfigPath)) {
            Set-InteractiveConfig
        }
        Assert-ServerConfig
        $config = Get-EffectiveConfig
        if ($InitializeOnly -or -not (Test-CompatibleRunningService -Config $config)) {
            Write-Host '初始化数据库：仅幂等创建缺失数据库和表，保留已有数据；不会安装 MySQL 或修改账号权限。'
            $initialized = Invoke-NodeCaptured -Arguments @($script:InitPath)
            if ($initialized.ExitCode -ne 0) {
                throw '数据库初始化失败。请自行安装并启动 MySQL，核对主机、端口、账号、密码及建库建表权限；脚本不会安装软件、授予权限或删除数据。'
            }
            Write-Host '数据库初始化成功，已有数据保留。'
            if (-not $InitializeOnly) {
                # Recheck after initialization to avoid launching over another process.
                if (-not (Test-CompatibleRunningService -Config $config)) {
                    Write-Host '正在前台启动本机服务。请保持窗口开启，按 Ctrl+C 停止本窗口启动的服务。'
                    & $script:NodeExecutable $script:ServerPath
                    $exitCode = $LASTEXITCODE
                    if ($exitCode -ne 0) {
                        throw '服务异常退出。请检查本机 MySQL、配置与端口占用；已有服务不会被终止。'
                    }
                    Write-Host '本窗口启动的服务已退出。'
                }
            }
        }
    }
}
catch {
    Write-Host ('错误：' + $_.Exception.Message) -ForegroundColor Red
    $exitCode = 1
}
finally {
    if ($locationPushed) { Pop-Location }
    [Console]::InputEncoding = $originalInputEncoding
    [Console]::OutputEncoding = $originalOutputEncoding
    $OutputEncoding = $originalPipelineEncoding
}
exit $exitCode
