param([int]$Epochs = 3, [int]$Batch = 24, [switch]$Reaudit)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
New-Item -ItemType Directory -Force data/logs | Out-Null
$freshPython = 'ai/.venv/Scripts/python.exe'
$freshLog = 'data/logs/pipeline.log'
$freshStream = [System.IO.File]::Open((Join-Path (Get-Location) $freshLog), 'Append', 'Write', 'ReadWrite')
$freshWriter = [System.IO.StreamWriter]::new($freshStream, [Text.UTF8Encoding]::new($false))
$freshWriter.AutoFlush = $true

function Invoke-FreshFlowPython {
    param([string[]] $Parameters)
    # Redirect stderr through the same stream for the live log and preserve the exit code.
    $ErrorActionPreference = 'Continue'
    & $freshPython -u @Parameters 2>&1 | ForEach-Object {
        $line = "$_"
        $freshWriter.WriteLine($line)
        $line
    }
    if ($LASTEXITCODE -ne 0) { throw "Python exited $LASTEXITCODE while running $Parameters" }
}

if ($Reaudit -or !(Test-Path data/dataset/audit.json)) {
    Invoke-FreshFlowPython -Parameters @('ai/prepare.py')
}
$models = @('cnn', 'resnet18', 'resnet50', 'efficientnet_b0', 'mobilenet_v3_large')
foreach ($model in $models) {
    Invoke-FreshFlowPython -Parameters @('ai/train.py', '--architecture', $model, '--epochs', $Epochs, '--batch', $Batch)
}
$best = Get-ChildItem ai/checkpoints/*-condition-224/metrics.json | ForEach-Object {
    Get-Content $_.FullName -Raw | ConvertFrom-Json
} | Sort-Object { $_.validation.macro_f1 } -Descending | Select-Object -First 1
Invoke-FreshFlowPython -Parameters @('ai/train.py', '--architecture', $best.config.architecture, '--multitask', '--epochs', $Epochs, '--batch', $Batch)
Invoke-FreshFlowPython -Parameters @('ai/select_model.py')
