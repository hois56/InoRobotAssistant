using System;
using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Markup;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.ComponentModel;
using System.Collections.Generic;
using System.Text.RegularExpressions;

partial class Setup {
    static readonly string[] Keys={"docs","cad","software","debug"};
    static readonly string[] Names={"문서 및 교육 영상","CAD 도면과 3D 파일","소프트웨어","디버깅 툴"};
    const string Product="InoRobot Assistant";
    static readonly string DefaultRoot=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),Product);
    static readonly string LegacyRoot=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),Product);
    static bool Same(string a,string b){return String.Equals(a,b,StringComparison.OrdinalIgnoreCase);}
    static Stream Resource(string name){return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);}
    static string TextFile(string name){using(var r=new StreamReader(Resource(name)))return r.ReadToEnd();}
    static readonly string[][] Rows=TextFile("catalog.tsv").Split('\n').Select(s=>s.Split('\t')).ToArray();
    static readonly long Core=long.Parse(TextFile("size.txt"));
    static long SelectedBytes(string[] keys){return Rows.Where(r=>keys.Contains(r[0])).Sum(r=>long.Parse(r[2]));}
    static string Units(long n){return n<1000000000?(n/1e6).ToString("N1")+" MB":(n/1e9).ToString("N2")+" GB";}
    const long Reserve=20000000;
    static readonly string Media=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"OfflineData");
    readonly Window window;
    readonly CheckBox[] choices=new CheckBox[Keys.Length];
    readonly string[] descriptions={
        "매뉴얼, 인증서, 통신 설정 파일과 교육 영상",
        "로봇과 컨트롤러의 DWG, DXF, STEP 도면",
        "InoRobotLab, InoRobotTP 배포 파일과 한글 패치",
        "통신 테스트, 로그 분석, 영점 보정 등 진단 도구"
    };
    enum Page { Start, Options, Progress, End }
    Page page;
    string root=DefaultRoot;
    string[] existing=new string[0];
    CancellationTokenSource running;
    T Find<T>(string name) where T:FrameworkElement { return (T)window.FindName(name); }
    Button ButtonOf(string name){return Find<Button>(name);}
    TextBlock Label(string name){return Find<TextBlock>(name);}
    bool Custom { get{return Find<RadioButton>("Custom").IsChecked==true;} }
    string[] Selection(){return Keys.Where((k,i)=>Custom&&choices[i].IsChecked==true).ToArray();}
    static BitmapImage Picture(string name){
        var b=new BitmapImage();
        using(var stream=Resource(name)){
            b.BeginInit();b.CacheOption=BitmapCacheOption.OnLoad;b.StreamSource=stream;b.EndInit();
        }
        b.Freeze();return b;
    }
    static string DataPath(string dir,string relative) {
        string file=Path.Combine(dir,relative);
        return relative.EndsWith(".stp",StringComparison.OrdinalIgnoreCase)||relative.EndsWith(".dxf",StringComparison.OrdinalIgnoreCase)?file+".gz":file;
    }
    static Tuple<Version,int> ParseVersion(string name){
        var m=Regex.Match(name,@"^(\d+\.\d+\.\d+)(?:b(\d+))?$");
        if(!m.Success)return null;
        Version v;
        if(!Version.TryParse(m.Groups[1].Value,out v))return null;
        int beta=int.MaxValue;
        if(m.Groups[2].Success&&!int.TryParse(m.Groups[2].Value,out beta))return null;
        return Tuple.Create(v,beta);
    }
    static bool IsOlderVersion(Tuple<Version,int> a,Tuple<Version,int> b){
        int cmp=a.Item1.CompareTo(b.Item1);
        return cmp!=0?cmp<0:a.Item2<b.Item2;
    }
    static IEnumerable<string> InstalledVersions(string root){
        if(!Directory.Exists(root)||IsLink(root))return Enumerable.Empty<string>();
        return Directory.GetDirectories(root).Select(dir=>new{dir,name=Path.GetFileName(dir),ver=ParseVersion(Path.GetFileName(dir))})
            .Where(x=>x.ver!=null&&!IsLink(x.dir)&&
                File.Exists(Path.Combine(x.dir,"InoRobot.exe"))&&File.Exists(Path.Combine(x.dir,"ready"))&&
                File.ReadAllText(Path.Combine(x.dir,"ready")).Trim()==x.name)
            .OrderByDescending(x=>x.ver.Item1).ThenByDescending(x=>x.ver.Item2)
            .Select(x=>x.dir).ToArray();
    }
    static IEnumerable<string> PreviousBetas(string root){
        var current=ParseVersion(Build.Version);
        return InstalledVersions(root).Where(dir=>{
            var ver=ParseVersion(Path.GetFileName(dir));
#if DELTA
            return IsOlderVersion(ver,current);
#else
            return ver.Item2!=int.MaxValue&&IsOlderVersion(ver,current);
#endif
        }).ToArray();
    }
    static bool IsLink(string path){return (File.GetAttributes(path)&FileAttributes.ReparsePoint)!=0;}
    static string Previous(string target){
#if DELTA
        return InstalledApp.Latest(target)??Path.Combine(target,Build.Version);
#else
        foreach(string dir in Same(target,DefaultRoot)?new[]{target,LegacyRoot}:new[]{target}){
            string current=Path.Combine(dir,Build.Version);
            if(File.Exists(Path.Combine(current,"ready")))return current;
            string previous=InstalledVersions(dir).FirstOrDefault();
            if(previous!=null)return previous;
        }
        return Path.Combine(target,Build.Version);
#endif
    }
    static string SavedRoot(){
        foreach(var location in new[]{Environment.SpecialFolder.Programs,Environment.SpecialFolder.DesktopDirectory}){
            string path=Path.Combine(Environment.GetFolderPath(location),Product+".lnk");
            if(!File.Exists(path))continue;
            try{
                dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                string target=shell.CreateShortcut(path).TargetPath;
                var dir=Path.GetDirectoryName(target);
                if(Path.GetFileName(target)=="Launcher.exe" && File.Exists(target) &&
                    !Same(dir,LegacyRoot) && File.Exists(Path.Combine(Previous(dir),"ready")))return dir;
            }catch(System.Runtime.InteropServices.COMException){}
        }
        return DefaultRoot;
    }
    void LoadSelection(){
        var saved=Path.Combine(Previous(root),"groups.json");
        existing=new string[0];
        if(File.Exists(saved)){
            var text=File.ReadAllText(saved);
            existing=Keys.Where(k=>text.Contains("\""+k+"\"")).ToArray();
            for(int i=0;i<Keys.Length;i++) choices[i].IsChecked=existing.Contains(Keys[i]);
            Find<RadioButton>(existing.Length==0?"Basic":"Custom").IsChecked=true;
        }
    }
    void ChooseLocation(){
        using(var dialog=new System.Windows.Forms.FolderBrowserDialog()){
            dialog.Description="설치할 상위 폴더를 선택하세요. 그 안에 InoRobot Assistant 폴더가 생성됩니다.";
            dialog.SelectedPath=Path.GetDirectoryName(root);
            if(dialog.ShowDialog(new Owner(window))!=System.Windows.Forms.DialogResult.OK)return;
            string folder=dialog.SelectedPath;
            string next=String.Equals(Path.GetFileName(folder),"InoRobot Assistant",StringComparison.OrdinalIgnoreCase)?folder:Path.Combine(folder,"InoRobot Assistant");
            if(String.Equals(root,next,StringComparison.OrdinalIgnoreCase))return;
            if(next.StartsWith(@"\\")||next.StartsWith(root+"\\",StringComparison.OrdinalIgnoreCase)){
                MessageBox.Show(window,"기존 설치 폴더 밖의 로컬 드라이브 위치를 선택하세요.",window.Title);
                return;
            }
            if(Directory.Exists(next)&&Directory.EnumerateFileSystemEntries(next).Any()&&!File.Exists(Path.Combine(Previous(next),"ready"))){
                MessageBox.Show(window,"기존 파일이 있습니다. 비어 있는 설치 위치를 선택하세요.",window.Title);
                return;
            }
            root=next;LoadSelection();RefreshSize();
        }
    }
    class Owner:System.Windows.Forms.IWin32Window {
        public IntPtr Handle{get;private set;}
        public Owner(Window w){Handle=new System.Windows.Interop.WindowInteropHelper(w).Handle;}
    }
    void CreateOptions(){
        var panel=Find<StackPanel>("Components");
        for(int i=0;i<choices.Length;i++){
            var size=new TextBlock{Text=Units(SelectedBytes(new[]{Keys[i]})),Style=(Style)window.FindResource("Amount")};
            var copy=new StackPanel();
            copy.Children.Add(new TextBlock{Text=Names[i],Style=(Style)window.FindResource("Name")});
            copy.Children.Add(new TextBlock{Text=descriptions[i],Style=(Style)window.FindResource("Detail")});
            DockPanel.SetDock(size,Dock.Right);
            var line=new DockPanel();line.Children.Add(size);line.Children.Add(copy);
            var option=new CheckBox{Content=line};
            System.Windows.Automation.AutomationProperties.SetName(option,Names[i]+" "+size.Text);
            choices[i]=option;panel.Children.Add(option);
        }
        foreach(var option in choices){
            option.Checked+=(s,e)=>RefreshSize();
            option.Unchecked+=(s,e)=>RefreshSize();
        }
    }
    Setup(){
        using(var input=Resource("Setup.xaml"))window=(Window)XamlReader.Load(input);
        window.Icon=Picture("app.ico");
        var work=SystemParameters.WorkArea;
        double zoom=Math.Min(1,Math.Min((work.Width-16)/932,(work.Height-16)/606));
        window.Width=Math.Floor(932*zoom);window.Height=Math.Floor(606*zoom);
        Find<Image>("Robot").Source=Picture("robot.png");
        Find<Image>("Wordmark").Source=Picture("logo.png");
        Label("Edition").Text="Windows용 오프라인 버전    ·    "+Build.Version;
        Label("BaseSize").Text=Units(Core);
        CreateOptions();
        root=SavedRoot();
        LoadSelection();
        if(File.Exists(Path.Combine(Previous(root),"ready"))){
            Find<CheckBox>("DesktopShortcut").IsChecked=File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),Product+".lnk"));
            Find<CheckBox>("MenuShortcut").IsChecked=File.Exists(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs),Product+".lnk"));
        }
        Find<RadioButton>("Custom").Checked+=(s,e)=>RefreshSize();
        Find<RadioButton>("Basic").Checked+=(s,e)=>RefreshSize();
        ButtonOf("Browse").Click+=(s,e)=>{
            try{ChooseLocation();}
            catch(Exception ex){MessageBox.Show(window,ex.Message,"설치 위치를 사용할 수 없습니다");}
        };
        ButtonOf("SelectAll").Click+=(s,e)=>{
            bool value=choices.Any(c=>c.IsChecked!=true);
            foreach(var c in choices)c.IsChecked=value;
        };
        ButtonOf("Back").Click+=(s,e)=>ShowPage(Page.Start);
        ButtonOf("Action").Click+=Continue;
        ButtonOf("Cancel").Click+=(s,e)=>window.Close();
        ButtonOf("Exit").Click+=(s,e)=>window.Close();
        ButtonOf("Minimize").Click+=(s,e)=>window.WindowState=WindowState.Minimized;
        Find<Border>("DragArea").MouseLeftButtonDown+=(s,e)=>window.DragMove();
        window.PreviewKeyDown+=(s,e)=>{if(e.Key==System.Windows.Input.Key.Escape){e.Handled=true;window.Close();}};
        window.Closing+=(s,e)=>{
            if(running==null)return;
            e.Cancel=true;
            if(!running.IsCancellationRequested&&MessageBox.Show(window,"설치를 취소하시겠습니까?",window.Title,MessageBoxButton.YesNo,MessageBoxImage.Question)==MessageBoxResult.Yes&&running!=null){
                running.Cancel();
                Label("Stage").Text="설치 취소 중";
                ButtonOf("Cancel").IsEnabled=false;
            }
        };
        ShowPage(Page.Start);
    }
    void Reveal(string name,bool show){Find<FrameworkElement>(name).Visibility=show?Visibility.Visible:Visibility.Collapsed;}
    void ShowPage(Page next){
        page=next;
        foreach(Page p in Enum.GetValues(typeof(Page)))Reveal(p+"Page",p==next);
        Reveal("Space",next==Page.Start||next==Page.Options);
        Reveal("Action",next!=Page.Progress);
        Reveal("Back",next==Page.Options);
        ButtonOf("Cancel").Content=next==Page.End?"닫기":"취소";
        ButtonOf("Cancel").IsEnabled=true;
        ButtonOf("Action").IsEnabled=true;
        if(next==Page.End) ButtonOf("Action").Content="지금 실행";
        else if(next==Page.Progress) SetProgress(0,"기본 프로그램 설치 중");
        else RefreshSize();
        if(window.IsVisible){
            if(next==Page.Options)choices[0].Focus();
            else if(next==Page.Start)Find<RadioButton>(Custom?"Custom":"Basic").Focus();
            else ButtonOf(next==Page.End?"Action":"Cancel").Focus();
        }
    }
    void RefreshSize(){
        var keys=Selection();
        bool forward=page==Page.Start&&Custom;
        long required=Core+SelectedBytes(keys)+Reserve;
        long free=0;
        try{free=new DriveInfo(Path.GetPathRoot(root)).AvailableFreeSpace;}catch(IOException){}
        Label("Total").Text=forward?"기본 "+Units(Core+Reserve):Units(required);
        Label("Folder").Text=root;Label("Folder").ToolTip=root;
        Label("Free").Text=Path.GetPathRoot(root).TrimEnd('\\')+"  "+Units(free)+" 사용 가능";
        ButtonOf("Action").Content=forward?"다음":"설치";
        // The Framework installer extracts into a temporary subdirectory before activation.
        int longest=Rows.Where(r=>keys.Contains(r[0])).Select(r=>DataPath("x",r[1]).Length-2).DefaultIfEmpty(0).Max();
        bool tooLong=root.Length+40+Math.Max(longest,100)>=260;
        ButtonOf("Action").IsEnabled=forward?free>=Core+Reserve:!tooLong&&free>=required&&(!Custom||keys.Length>0);
        ButtonOf("SelectAll").Content=keys.Length==4?"전체 해제":"전체 선택";
        string warning=File.Exists(Path.Combine(root,Build.Version,"ready"))&&existing.Except(keys).Any()
            ?"이번에 선택하지 않은 기존 자료는 재설치 후 삭제됩니다.":"";
        Label("Warning").Text=free<Core+Reserve?"디스크 공간이 부족합니다. 설치 위치를 변경하세요.":forward?"":tooLong?"설치 경로가 너무 깁니다. 더 짧은 경로를 선택하세요.":warning;
        if(page!=Page.Options)return;
        var prior=Previous(root);
        long download=Rows.Where(r=>keys.Contains(r[0])&&r[5]!="embedded"&&!File.Exists(Path.Combine(Media,r[1]))&&!File.Exists(DataPath(prior,r[1]))).Sum(r=>long.Parse(r[2]));
        Label("Downloads").Text=keys.Length==0?"설치할 자료를 하나 이상 선택하세요.":download>0
            ?"예상 다운로드  "+Units(download)+"    ·    설치 중 인터넷 연결이 필요합니다."
            :"선택한 자료를 이 PC 또는 설치 미디어에서 가져옵니다.";
        Label("Note").Text=tooLong?"설치 경로가 너무 깁니다. 이전 화면에서 더 짧은 경로를 선택하세요.":free<required?"디스크 공간이 부족합니다. 자료를 줄이거나 설치 위치를 변경하세요.":warning!=""?warning:
            "자료 파일만 저장합니다. 소프트웨어와 디버깅 툴은 자동으로 실행되지 않습니다.";
    }
    void SetProgress(int value,string detail){
        Label("Stage").Text=value==1000?"설치 마무리 중":value*1.0/1000*(Core+SelectedBytes(Selection()))<Core?"프로그램 설치 중":"오프라인 자료 설치 중";
        Label("Percent").Text=(value/10)+"%";
        Find<Border>("Bar").Width=482*value/1000.0;
        Label("Status").Text=detail;Label("Status").ToolTip=detail;
        Label("ProgressCaption").Text="설치 위치\n"+root;
    }
    async void Continue(object sender,RoutedEventArgs e){
        if(running!=null)return;
        if(page==Page.End){
            try{Process.Start(Path.Combine(root,"Launcher.exe"));window.Close();}
            catch(Exception ex){MessageBox.Show(window,ex.Message,"실행 실패");}
            return;
        }
        if(page==Page.Start&&Custom){ShowPage(Page.Options);return;}
        var previous=page;
        var selected=Selection();
        bool desktop=Find<CheckBox>("DesktopShortcut").IsChecked==true;
        bool menu=Find<CheckBox>("MenuShortcut").IsChecked==true;
        var job=new CancellationTokenSource();
        running=job;ShowPage(Page.Progress);
        var progress=new Progress<Tuple<int,string>>(p=>{if(running==job&&!job.IsCancellationRequested)SetProgress(p.Item1,p.Item2);});
        try{
            await Task.Run(()=>InstallForUser(root,selected,desktop,menu,progress,job.Token));
            Label("LaunchHint").Text=desktop||menu
                ?(desktop&&menu?"바탕화면과 시작 메뉴":desktop?"바탕화면":"시작 메뉴")+"에 바로가기를 만들었습니다."
                :"다음에 실행할 때는 아래 파일을 여세요.\n"+Path.Combine(root,"Launcher.exe");
            Label("Summary").Text=selected.Length==0?"InoRobot Assistant 기본 프로그램을 설치했습니다.":
                "기본 프로그램과 다음 자료를 설치했습니다.\n"+String.Join(", ",selected.Select(k=>Names[Array.IndexOf(Keys,k)]));
            ShowPage(Page.End);
        }catch(OperationCanceledException){ShowPage(previous);}
        catch(Win32Exception ex){
            if(ex.NativeErrorCode==1223){
                ShowPage(Page.Start);
                Label("Warning").Text="관리자 승인을 취소했습니다. 변경을 눌러 다른 위치를 선택할 수 있습니다.";
            }else{ShowPage(previous);MessageBox.Show(window,ex.Message,"설치 실패");}
        }
        catch(Exception ex){ShowPage(previous);MessageBox.Show(window,ex.Message,"설치 실패",MessageBoxButton.OK,MessageBoxImage.Error);}
        finally{job.Dispose();running=null;}
    }
    static void InstallForUser(string target,string[] selected,bool desktop,bool menu,IProgress<Tuple<int,string>> progress,CancellationToken token){
        if(Same(target,DefaultRoot)&&!InstallWorker.IsAdmin())
            InstallWorker.Run(selected,progress,token);
        else Install(target,selected,Media,progress,token);
        using(var key=Microsoft.Win32.Registry.CurrentUser.CreateSubKey(InstallKey)){
            key.SetValue("InstallLocation",target);
            key.SetValue("SystemComponent",1,Microsoft.Win32.RegistryValueKind.DWord);
        }
        Shortcut(target,Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),desktop);
        Shortcut(target,Environment.GetFolderPath(Environment.SpecialFolder.Programs),menu);
        if(Same(target,DefaultRoot))CleanupBetas(LegacyRoot,true);
    }
    // Remove only recognized package files. Never traverse junctions or remove user additions.
    static void CleanupBetas(string parent,bool legacy){
        var old=PreviousBetas(parent).ToArray();
        if(old.Length==0)return;
        var known=new HashSet<string>(StringComparer.OrdinalIgnoreCase){"groups.json","ready",@"2_3DSimulation\bridge\InoRobotVirtualControllerBridge.zip"};
        foreach(var entry in CoreFiles)known.Add(entry[0].Replace('/','\\'));
        foreach(string dir in old){
            foreach(var row in Rows)known.Add(DataPath(dir,row[1]).Substring(dir.Length+1).Replace('/','\\'));
            var pending=new Stack<string>();
            var dirs=new List<string>();
            var files=new List<string>();
            pending.Push(dir);
            while(pending.Count>0){
                string folder=pending.Pop();
                dirs.Add(folder);
                foreach(string child in Directory.EnumerateFileSystemEntries(folder)){
                    if(IsLink(child))continue;
                    if(Directory.Exists(child))pending.Push(child);
                    else {
                        string relative=child.Substring(dir.Length+1);
                        if(known.Contains(relative)||System.Text.RegularExpressions.Regex.IsMatch(relative,@"^packed\\[a-f0-9]{64}$"))files.Add(child);
                    }
                }
            }
            using(File.Open(Path.Combine(dir,"InoRobot.exe"),FileMode.Open,FileAccess.Read,FileShare.None)){}
            foreach(var file in files)File.Delete(file);
            dirs.Reverse();
            foreach(var folder in dirs)if(!Directory.EnumerateFileSystemEntries(folder).Any())Directory.Delete(folder);
        }
        string launcher=Path.Combine(parent,"Launcher.exe");
        if(legacy&&File.Exists(launcher)&&!IsLink(launcher)&&
           !Directory.GetDirectories(parent).Any(d=>File.Exists(Path.Combine(d,"ready")))){
            using(var hash=SHA256.Create())
            using(var input=File.OpenRead(launcher))
            using(var embedded=Resource("Launcher.exe"))
                if(!hash.ComputeHash(input).SequenceEqual(hash.ComputeHash(embedded)))return;
            File.Delete(launcher);
            if(!Directory.EnumerateFileSystemEntries(parent).Any())Directory.Delete(parent);
        }
    }
    static void Save(Stream input,string file){
        using(input)using(var output=File.Create(file)) input.CopyTo(output);
    }
    static void Shortcut(string root,string folder,bool enabled) {
        string file=Path.Combine(folder,Product+".lnk");
        if(!enabled&&!File.Exists(file))return;
        dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        dynamic link=shell.CreateShortcut(file);
        if(!enabled){
            if(!IsLink(file)&&Same((string)link.TargetPath,Path.Combine(root,"Launcher.exe"))&&String.IsNullOrEmpty((string)link.Arguments))File.Delete(file);
            return;
        }
        link.TargetPath=Path.Combine(root,"Launcher.exe");
        link.Arguments="";
        link.WorkingDirectory=root;
        link.IconLocation=link.TargetPath+",0";
        link.Save();
    }
    static void Transfer(Stream source,string target,string[] row,Action<int> step,CancellationToken ct){
        using(var sha=SHA256.Create())
        using(var file=File.Create(target))
        using(var output=target.EndsWith(".gz")?(Stream)new GZipStream(file,CompressionLevel.Fastest):file){
            byte[] buffer=new byte[131072];
            long n=0;
            int count;
            while((count=source.Read(buffer,0,buffer.Length))>0){
                ct.ThrowIfCancellationRequested();
                n+=count;
                if(n>long.Parse(row[2]))throw new InvalidDataException("파일 크기 불일치");
                sha.TransformBlock(buffer,0,count,null,0);
                output.Write(buffer,0,count);
                step(count);
            }
            sha.TransformFinalBlock(buffer,0,0);
            string hash=BitConverter.ToString(sha.Hash).Replace("-","").ToLowerInvariant();
            if(hash!=row[3]&&hash!=row[4])throw new InvalidDataException("파일 검증 실패");
        }
    }
    // Sync clients and virus scanners can briefly hold a handle on a newly written directory.
    static void MovePackage(string source,string destination){
        for(int attempt=0;;attempt++){
            try{Directory.Move(source,destination);return;}
            catch(IOException ex){
                int code=ex.HResult&65535;
                if(attempt>=8||(code!=5&&code!=32&&code!=33)||Directory.Exists(destination))throw;
            }
            catch(UnauthorizedAccessException){if(attempt>=8)throw;}
            Thread.Sleep(150*(attempt+1));
        }
    }
    static void Install(string root,string[] selected,string media,IProgress<Tuple<int,string>> reporter,CancellationToken ct) {
        ct.ThrowIfCancellationRequested();
        Directory.CreateDirectory(root);
        string dest=Path.Combine(root,Build.Version);
        if(IsLink(root)||(Directory.Exists(dest)&&IsLink(dest)))throw new IOException("설치 폴더로 연결된 다른 폴더를 사용할 수 없습니다.");
        string installed=Path.Combine(dest,"InoRobot.exe");
        if(File.Exists(installed)){
            try{using(File.Open(installed,FileMode.Open,FileAccess.Read,FileShare.None)){}}
            catch(IOException){throw new IOException("열려 있는 InoRobot Assistant 창을 닫고 15초 후 다시 시도하세요.");}
        }
        if(Directory.Exists(dest)&&!File.Exists(Path.Combine(dest,"ready")))throw new Exception("기존 폴더를 확인하세요. "+dest);
        long done=0,total=Core+SelectedBytes(selected);
        if(new DriveInfo(Path.GetPathRoot(root)).AvailableFreeSpace<total+Reserve)
            throw new IOException("설치할 디스크에 "+Units(total+Reserve)+" 이상의 빈 공간이 필요합니다.");
        string stage=Path.Combine(root,"stage-"+Guid.NewGuid().ToString("N"));
        string previous=Previous(root);
        Directory.CreateDirectory(stage);
        var clock=Stopwatch.StartNew();
        Action<string> report=name=>{
            if(reporter!=null&&clock.ElapsedMilliseconds>100){
                int value=(int)Math.Min(999,1000*done/total);
                reporter.Report(Tuple.Create(value,name));clock.Restart();
            }
        };
        try{
#if DELTA
            CopyVerifiedCore(previous,stage);
            done=Core;
#else
            using(var zip=new ZipArchive(Resource("core.zip"),ZipArchiveMode.Read)){
                foreach(var entry in zip.Entries){
                    ct.ThrowIfCancellationRequested();
                    string file=Path.Combine(stage,entry.FullName);
                    Directory.CreateDirectory(Path.GetDirectoryName(file));
                    entry.ExtractToFile(file);
                    done+=entry.Length;
                    report("프로그램 파일 압축 해제 중");
                }
            }
#endif
            var handler=new HttpClientHandler{AutomaticDecompression=DecompressionMethods.Deflate|DecompressionMethods.GZip};
            using(var client=new HttpClient(handler)){
                client.DefaultRequestHeaders.UserAgent.ParseAdd("InoRobotAssistant/0.1");
                foreach(var row in Rows.Where(r=>selected.Contains(r[0]))){
                    ct.ThrowIfCancellationRequested();
                    string relative=row[1],file=DataPath(stage,relative),local=Path.Combine(media,relative);
                    bool compressed=file.EndsWith(".gz");
                    Directory.CreateDirectory(Path.GetDirectoryName(file));
                    string name=Path.GetFileName(relative);
                    Action<int> advance=count=>{done+=count;report(name);};
                    try{
                        string prior=DataPath(previous,relative);
                        bool reused=false;
                        if(row[5]=="embedded") {
                            using(var input=Resource(row[3]))Transfer(input,file,row,advance,ct);
                            reused=true;
                        }else if(File.Exists(local)){
                            using(var input=File.OpenRead(local))Transfer(input,file,row,advance,ct);
                            reused=true;
                        }else if(File.Exists(prior)){
                            long before=done;
                            try{
                                using(var input=File.OpenRead(prior))
                                using(var data=compressed?(Stream)new GZipStream(input,CompressionMode.Decompress):input)Transfer(data,file,row,advance,ct);
                                reused=true;
                            }catch(InvalidDataException){
                                done=before;
                                if(File.Exists(file))File.Delete(file);
                            }
                        }
                        if(!reused){
#if DELTA
                            throw new InvalidDataException("준비한 자료가 변경되었습니다.");
#else
                            using(var response=client.GetAsync(row[5],HttpCompletionOption.ResponseHeadersRead,ct).GetAwaiter().GetResult()){
                                response.EnsureSuccessStatusCode();
                                using(var input=response.Content.ReadAsStreamAsync().GetAwaiter().GetResult())
                                using(ct.Register(()=>input.Dispose()))Transfer(input,file,row,advance,ct);
                            }
#endif
                        }
                    }catch(Exception ex){
                        ct.ThrowIfCancellationRequested();
                        throw new IOException(name+"\n"+ex.GetBaseException().Message+"\n인터넷 연결 또는 OfflineData 폴더를 확인하세요.",ex);
                    }
                }
            }
            ct.ThrowIfCancellationRequested();
            if(reporter!=null)reporter.Report(Tuple.Create(1000,"실행기와 바로가기 설정 중"));
            File.WriteAllText(Path.Combine(stage,"groups.json"),"["+string.Join(",",selected.Select(x=>"\""+x+"\""))+"]");
            File.WriteAllText(Path.Combine(stage,"ready"),Build.Version);
            string temp=stage+".exe",launcher=Path.Combine(root,"Launcher.exe");
            Save(Resource("Launcher.exe"),temp);
            if(File.Exists(launcher))File.Replace(temp,launcher,null);else File.Move(temp,launcher);
            string old=stage+".old";
            if(Directory.Exists(dest))MovePackage(dest,old);
            try {MovePackage(stage,dest);}
            catch {if(Directory.Exists(old))MovePackage(old,dest);throw;}
            if(Directory.Exists(old))Directory.Delete(old,true);
            try{CleanupBetas(root,false);}catch(IOException){}catch(UnauthorizedAccessException){}
        }finally{
            if(Directory.Exists(stage)) Directory.Delete(stage,true);
        }
    }
    [STAThread] static int Main(string[] args){
        
        ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
#if DELTA
        if(args.Length==3&&args[0]=="--program-files")return InstallWorker.Receive(args);
        return UpdateMain(args);
#else
        if((args.Length==3&&args[0]=="--program-files")||(args.Length==5&&args[0]=="--test-files"))return InstallWorker.Receive(args);
        if(args.Length==4&&args[0]=="--test"){
            try {
                string root=Path.GetFullPath(args[1]);
                if(Directory.Exists(root))throw new IOException("Test directory exists");
                var selected=Keys.Where(k=>args[2].Split(',').Contains(k)).ToArray();
                InstallWorker.Run(selected,null,CancellationToken.None,root,args[3]);
                Shortcut(root,root,true);
                return 0;
            } catch(Exception e){Console.Error.WriteLine(e);return 1;}
        }
        using(var mutex=new Mutex(false,@"Local\InoRobotDesktopSetup")){
            if(!mutex.WaitOne(0))return 2;
            var app=new Application();
            app.Run(new Setup().window);
        }
        return 0;
#endif
    }
}


