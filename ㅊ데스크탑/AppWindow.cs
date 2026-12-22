using System;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Drawing;
using System.Diagnostics;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class AppWindows : ApplicationContext {
    readonly string origin,profile;
    readonly NamedPipeServerStream pipe;
    readonly System.Collections.Generic.List<Form> windows=new System.Collections.Generic.List<Form>();
    CoreWebView2Environment environment;
    bool closing;

    public static bool ValidRoute(string value){
        return value!=null && value.Length<1024 && Regex.IsMatch(value,@"^/(?!/)[A-Za-z0-9_/-]*\z");
    }
    public static void Activate(string key,string route){
        using(var client=new NamedPipeClientStream(".","InoRobotWindow-"+key,PipeDirection.Out)){
            client.Connect(12000);
            using(var writer=new StreamWriter(client))writer.WriteLine(route);
        }
    }
    public AppWindows(string url,string key,string route,string userData){
        origin=url;
        profile=Path.Combine(userData,"WebView2");
        pipe=new NamedPipeServerStream("InoRobotWindow-"+key,PipeDirection.In,1,
            PipeTransmissionMode.Byte,PipeOptions.Asynchronous);
        var main=CreateWindow();
        main.Shown+=async(s,e)=>{
            try{
                environment=await CoreWebView2Environment.CreateAsync(null,profile);
                if(closing)return;
                var browser=await Initialize(main);
                if(closing)return;
                browser.Navigate(origin+route);
                await ReceiveLaunches();
            }catch(WebView2RuntimeNotFoundException){
                Fail("Microsoft Edge WebView2 런타임이 필요합니다. 설치한 후 프로그램을 다시 실행하세요.");
            }catch(Exception error){Fail(error.Message);}
        };
        main.Show();
    }
    void Fail(string message){
        if(closing)return;
        MessageBox.Show(message,"InoRobot Assistant",MessageBoxButtons.OK,MessageBoxIcon.Error);
        foreach(var window in windows.ToArray())window.Close();
    }
    async Task ReceiveLaunches(){
        while(!closing){
            await Task.Factory.FromAsync(pipe.BeginWaitForConnection,pipe.EndWaitForConnection,null);
            if(closing)return;
            string route;
            using(var reader=new StreamReader(pipe,System.Text.Encoding.UTF8,false,1024,true))route=await reader.ReadLineAsync();
            pipe.Disconnect();
            if(closing||!ValidRoute(route))continue;
            var window=windows[0];
            if(route!="/"){
                window=CreateWindow();
                window.Show();
                var browser=await Initialize(window);
                browser.Navigate(origin+route);
            }
            if(window.WindowState==FormWindowState.Minimized)window.WindowState=FormWindowState.Normal;
            window.Activate();
            window.BringToFront();
        }
    }
    Form CreateWindow(){
        var form=new Form{
            Text="InoRobot Assistant  "+Build.Version,Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath),
            BackColor=Color.White,StartPosition=FormStartPosition.CenterScreen,
            MinimumSize=new Size(800,540),Size=new Size(1360,900),WindowState=FormWindowState.Maximized
        };
        var view=new WebView2{Dock=DockStyle.Fill};
        form.Controls.Add(view);
        windows.Add(form);
        form.FormClosed+=(s,e)=>{
            windows.Remove(form);
            if(windows.Count==0){
                closing=true;
                pipe.Dispose();
                ExitThread();
            }
        };
        return form;
    }
    bool Internal(string address){
        return address=="about:blank" || address.StartsWith(origin+"/",StringComparison.OrdinalIgnoreCase)
            || address.StartsWith("blob:"+origin+"/",StringComparison.OrdinalIgnoreCase);
    }
    static void External(string address,bool userAction){
        Uri uri;
        if(!userAction || !Uri.TryCreate(address,UriKind.Absolute,out uri) ||
            (uri.Scheme!="https" && uri.Scheme!="http" && uri.Scheme!="mailto"))return;
        try{Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true});}
        catch(Exception ex){MessageBox.Show(ex.Message,"외부 링크 열기");}
    }
    async Task<CoreWebView2> Initialize(Form form){
        var view=(WebView2)form.Controls[0];
        await view.EnsureCoreWebView2Async(environment);
        var core=view.CoreWebView2;
        core.Settings.AreDevToolsEnabled=false;
        core.Settings.IsStatusBarEnabled=false;
        core.Settings.IsPasswordAutosaveEnabled=false;
        core.Settings.IsGeneralAutofillEnabled=false;
        core.Settings.AreHostObjectsAllowed=false;
        core.NavigationStarting+=(s,e)=>{
            if(Internal(e.Uri))return;
            e.Cancel=true;
            External(e.Uri,e.IsUserInitiated);
        };
        core.NewWindowRequested+=async(s,e)=>{
            e.Handled=true;
            if(!Internal(e.Uri)){External(e.Uri,e.IsUserInitiated);return;}
            using(var deferred=e.GetDeferral()){
                var child=CreateWindow();
                try{
                    child.Show();
                    e.NewWindow=await Initialize(child);
                }catch(Exception ex){
                    child.Close();
                    if(!closing)MessageBox.Show(ex.Message,"새 창 열기");
                }
            }
        };
        core.WindowCloseRequested+=(s,e)=>form.Close();
        core.DocumentTitleChanged+=(s,e)=>{
            form.Text="InoRobot Assistant  "+Build.Version+
                (String.IsNullOrEmpty(core.DocumentTitle) || core.DocumentTitle.StartsWith("Inovance Robot Assistant")?"":"   —   "+core.DocumentTitle);
        };
        core.ContainsFullScreenElementChanged+=(s,e)=>{
            form.FormBorderStyle=core.ContainsFullScreenElement?FormBorderStyle.None:FormBorderStyle.Sizable;
            form.WindowState=FormWindowState.Maximized;
        };
        view.Focus();
        return core;
    }
}
