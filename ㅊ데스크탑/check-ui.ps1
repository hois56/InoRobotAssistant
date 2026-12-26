$ErrorActionPreference='Stop'
Add-Type -AssemblyName PresentationFramework
$exe=(Get-ChildItem -LiteralPath dist -Filter '*-Setup.exe' | Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
$asm=[Reflection.Assembly]::LoadFile($exe)
$type=$asm.GetType('Setup')
$setup=[Activator]::CreateInstance($type,$true)
$flags=[Reflection.BindingFlags]'NonPublic,Instance'
$win=$type.GetField('window',$flags).GetValue($setup)
$go=$type.GetMethod('ShowPage',$flags)
$pages=$go.GetParameters()[0].ParameterType
$surface=$win.FindName('Surface')
function Show-InstallerStep([string]$page){
  $go.Invoke($setup,@([Enum]::Parse($pages,$page)))
}
function Save-InstallerView([string]$file,[double]$zoom=1){
  $view=$win.Content
  $size=New-Object Windows.Size( ([int](932*$zoom)), ([int](606*$zoom)) )
  $view.Measure($size)
  $view.Arrange((New-Object Windows.Rect((New-Object Windows.Point(0,0)),$size)))
  $view.UpdateLayout()
  $bmp=New-Object Windows.Media.Imaging.RenderTargetBitmap($size.Width,$size.Height,96,96,[Windows.Media.PixelFormats]::Pbgra32)
  $bmp.Render($view)
  $encoder=New-Object Windows.Media.Imaging.PngBitmapEncoder
  $encoder.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bmp))
  $stream=[IO.File]::Create("$pwd/tmp/$file.png")
  try{$encoder.Save($stream)}finally{$stream.Dispose()}
}
$basic=$win.FindName('Basic')
$custom=$win.FindName('Custom')
$action=$win.FindName('Action')
$hover=[Windows.UIElement].GetField('IsMouseOverPropertyKey',[Reflection.BindingFlags]'NonPublic,Static').GetValue($null)
$press=[Windows.Controls.Primitives.ButtonBase].GetField('IsPressedPropertyKey',[Reflection.BindingFlags]'NonPublic,Static').GetValue($null)
function Test-ButtonStates([string]$name,[string]$preview=''){
  $button=$win.FindName($name)
  $null=$button.ApplyTemplate()
  $edge=$button.Template.FindName('edge',$button)
  foreach($state in 'normal','hover','pressed'){
    $button.SetValue($hover,($state -ne 'normal'))
    $button.SetValue($press,($state -eq 'pressed'))
    $button.UpdateLayout()
    $fg=$button.Foreground.Color
    $bg=$edge.Background.Color
    if($preview -and $state -eq 'hover'){Save-InstallerView $preview}
    $ink=0.2126*$fg.ScR + 0.7152*$fg.ScG + 0.0722*$fg.ScB
    $paper=0.2126*$bg.ScR + 0.7152*$bg.ScG + 0.0722*$bg.ScB
    $ratio=([Math]::Max($ink,$paper)+0.05)/([Math]::Min($ink,$paper)+0.05)
    if($ratio -lt 4.5){throw "$name $state $fg on $bg contrast $ratio"}
    if($name -eq 'Action'){Write-Output "$($button.Content) $state $fg on $bg contrast $([math]::Round($ratio,2))"}
  }
  $button.SetValue($press,$false)
  $button.SetValue($hover,$false)
}
$basic.IsChecked=$true
Show-InstallerStep Start
$desktop=$win.FindName('DesktopShortcut')
$menu=$win.FindName('MenuShortcut')
if(!$desktop -or !$menu){throw 'Missing shortcut options'}
foreach($mask in 0..3){
  $desktop.IsChecked=[bool]($mask -band 1)
  $menu.IsChecked=[bool]($mask -band 2)
  if(!$action.IsEnabled){throw 'Shortcut options blocked installation'}
}
if($action.Content -ne '설치' -or !$action.IsEnabled){throw 'Basic setup'}
Save-InstallerView 'installer-start'
$warning=$win.FindName('Warning')
$warning.Text='관리자 승인을 취소했습니다. 변경을 눌러 다른 위치를 선택할 수 있습니다.'
Save-InstallerView 'installer-warning'
if($warning.TranslatePoint((New-Object Windows.Point(0,$warning.ActualHeight)),$surface).Y -gt 520){throw 'Warning overlaps footer'}
$warning.Text=''
Test-ButtonStates 'Action' 'installer-hover'
Test-ButtonStates 'Cancel'
Test-ButtonStates 'Browse'
$custom.IsChecked=$true
$desktop.IsChecked=$false
if($action.Content -ne '다음'){throw 'Custom setup'}
Test-ButtonStates 'Action'
$action.RaiseEvent((New-Object Windows.RoutedEventArgs([Windows.Controls.Button]::ClickEvent)))
if($win.FindName('OptionsPage').Visibility -ne 'Visible'){throw 'Options navigation'}
$choices=$win.FindName('Components').Children
if($choices.Count -ne 4){throw 'Four download categories are required'}
foreach($i in 0..15){
  foreach($j in 0..3){$choices[$j].IsChecked=[bool]($i -band (1 -shl $j))}
  if($action.IsEnabled -ne ($i -ne 0)){throw 'Invalid install state'}
  if($i -eq 3){Save-InstallerView 'installer-options'}
}
Save-InstallerView 'installer-small' 0.8
Test-ButtonStates 'Back'
Test-ButtonStates 'SelectAll'
$win.FindName('SelectAll').RaiseEvent((New-Object Windows.RoutedEventArgs([Windows.Controls.Button]::ClickEvent)))
if($action.IsEnabled){throw 'All deselected'}
$win.FindName('SelectAll').RaiseEvent((New-Object Windows.RoutedEventArgs([Windows.Controls.Button]::ClickEvent)))
$expectedBytes=[long](Get-Content tmp/size.txt)+20000000+((Get-Content tmp/catalog.tsv | ForEach-Object {[long]($_ -split "`t")[2]} | Measure-Object -Sum).Sum)
$expectedTotal=if($expectedBytes -lt 1000000000){($expectedBytes/1e6).ToString('N1')+' MB'}else{($expectedBytes/1e9).ToString('N2')+' GB'}
if($win.FindName('Total').Text -ne $expectedTotal){throw "$($win.FindName('Total').Text) != $expectedTotal"}
$win.FindName('Back').RaiseEvent((New-Object Windows.RoutedEventArgs([Windows.Controls.Button]::ClickEvent)))
if(!$custom.IsChecked -or $win.FindName('StartPage').Visibility -ne 'Visible'){throw 'Selection lost'}
if($desktop.IsChecked -or !$menu.IsChecked){throw 'Shortcut preference lost'}
Show-InstallerStep Progress
$type.GetMethod('SetProgress',$flags).Invoke($setup,@(420,'InoRobotLab_TP_SPC25K16_MultiVC.zip'))
Save-InstallerView 'installer-progress'
Show-InstallerStep End
$win.FindName('Summary').Text="기본 프로그램과 다음 자료를 설치했습니다.\n문서 및 교육 영상, CAD 도면과 3D 파일".Replace('\n',[Environment]::NewLine)
Save-InstallerView 'installer-end'
Test-ButtonStates 'Action'
$win.Close()
Write-Output '16 selection states, navigation, progress and completion verified'
