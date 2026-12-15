// Chronicle Windows 10+ sampler. Only the current user's foreground application,
// optional top-level caption / Chrome document host, idle age and OS state.
// No keyboard contents, screenshots, browsing history, or page text.
#define _WIN32_WINNT 0x0A00
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <wtsapi32.h>
#include <powrprof.h>
#include <appmodel.h>
#include <objbase.h>
#include <oleauto.h>
#include <uiautomationclient.h>
#include <wrl/client.h>
#include <cstdio>
#include <cwchar>
#include <cwctype>
#include <deque>
#include <vector>
#include "windows-usage-core.h"
using namespace ChronicleUsage;
static HWND windowHandle=nullptr;
static State state;
static HANDLE outputWake=nullptr;
static CRITICAL_SECTION outputLock;
static std::deque<std::string> outputQueue;
static bool outputClosing=false,configured=false;
static DWORD cachedPid=0;
static std::string cachedName,cachedId;
static volatile LONG pendingCommands=0,foregroundPending=0;
static constexpr UINT COMMAND_MESSAGE=WM_APP+1,FOREGROUND_MESSAGE=WM_APP+2,SITE_MESSAGE=WM_APP+3;
static constexpr GUID SessionDisplay={0x2b84c20e,0xad23,0x4ddf,{0x93,0xdb,0x05,0xff,0xbd,0x7e,0xfc,0xa5}};
static unsigned long long WallMs(){FILETIME f;GetSystemTimeAsFileTime(&f);ULARGE_INTEGER n;n.LowPart=f.dwLowDateTime;n.HighPart=f.dwHighDateTime;return (n.QuadPart-116444736000000000ULL)/10000;}
static std::string UTF8(const std::wstring& text){if(text.empty())return {};int n=WideCharToMultiByte(CP_UTF8,0,text.data(),int(text.size()),nullptr,0,nullptr,nullptr);if(n<=0)return {};std::string out(n,'\0');WideCharToMultiByte(CP_UTF8,0,text.data(),int(text.size()),out.data(),n,nullptr,nullptr);return out;}
static void Emit(std::string line){
  EnterCriticalSection(&outputLock);
  // Never accumulate unbounded history or block the window-message pump on IO.
  // Exit on congestion so the parent records an explicit capture interruption.
  if(outputQueue.size()>=256){LeaveCriticalSection(&outputLock);ExitProcess(3);}
  outputQueue.push_back(std::move(line)+'\n');LeaveCriticalSection(&outputLock);SetEvent(outputWake);
}
static DWORD WINAPI OutputThread(void*){
  HANDLE out=GetStdHandle(STD_OUTPUT_HANDLE);
  for(;;){WaitForSingleObject(outputWake,INFINITE);
    for(;;){EnterCriticalSection(&outputLock);if(outputQueue.empty()){bool close=outputClosing;LeaveCriticalSection(&outputLock);if(close)return 0;break;}std::string line=std::move(outputQueue.front());outputQueue.pop_front();LeaveCriticalSection(&outputLock);
      size_t sent=0;while(sent<line.size()){DWORD n=0;if(!WriteFile(out,line.data()+sent,DWORD(line.size()-sent),&n,nullptr)||!n)ExitProcess(0);sent+=n;}
    }
  }
}
static void RefreshLockState(){
  LPWSTR buffer=nullptr;DWORD bytes=0;
  if(WTSQuerySessionInformationW(WTS_CURRENT_SERVER_HANDLE,WTS_CURRENT_SESSION,WTSSessionInfoEx,&buffer,&bytes)){
    if(bytes>=sizeof(WTSINFOEXW)){auto info=reinterpret_cast<WTSINFOEXW*>(buffer);if(info->Level==1){DWORD flags=info->Data.WTSInfoExLevel1.SessionFlags;if(flags==WTS_SESSIONSTATE_LOCK||flags==WTS_SESSIONSTATE_UNLOCK){state.locked=flags==WTS_SESSIONSTATE_LOCK;state.lockKnown=true;}state.disconnected=info->Data.WTSInfoExLevel1.SessionState!=WTSActive;}}
    WTSFreeMemory(buffer);
  }
}
static DWORD ForegroundPid(HWND hwnd){DWORD pid=0;GetWindowThreadProcessId(hwnd,&pid);return pid;}

// UIA is only consulted when explicitly enabled. Accept a single visible Chrome
// renderer belonging to this foreground window. A split view is ambiguous.
struct Renderer { DWORD pid; HWND handle=nullptr; bool ambiguous=false; };
static BOOL CALLBACK FindRenderer(HWND child,LPARAM param){
  auto& result=*reinterpret_cast<Renderer*>(param);
  wchar_t cls[64]{};
  if(!IsWindowVisible(child)||ForegroundPid(child)!=result.pid||!GetClassNameW(child,cls,64)||
     wcscmp(cls,L"Chrome_RenderWidgetHostHWND")!=0)return TRUE;
  RECT rect{};
  if(!GetWindowRect(child,&rect)||IsRectEmpty(&rect))return TRUE;
  if(result.handle){result.ambiguous=true;return FALSE;}
  result.handle=child;
  return TRUE;
}
struct SiteProbe {
  HWND owner,front;
  DWORD pid;
  ULONGLONG deadline;
  volatile LONG active=1;
  std::string host;
};
static constexpr UINT_PTR SiteTimer=2;
static constexpr DWORD SiteTimeout=250;
static SiteProbe* pendingSite=nullptr;
static std::string pendingLine;
static bool StillForeground(SiteProbe& job){
  return InterlockedCompareExchange(&job.active,1,1)==1&&GetTickCount64()<=job.deadline&&
    GetForegroundWindow()==job.front&&ForegroundPid(job.front)==job.pid&&IsWindowVisible(job.front)&&!IsIconic(job.front);
}
static std::string ReadDocumentHost(SiteProbe& job){
  using Microsoft::WRL::ComPtr;
  if(!StillForeground(job))return {};
  Renderer renderer{job.pid};
  EnumChildWindows(job.front,FindRenderer,reinterpret_cast<LPARAM>(&renderer));
  if(!renderer.handle||renderer.ambiguous||GetAncestor(renderer.handle,GA_ROOT)!=job.front)return {};
  ComPtr<IUIAutomation2> client;
  if(FAILED(CoCreateInstance(__uuidof(CUIAutomation8),nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&client)))||
     FAILED(client->put_ConnectionTimeout(100))||FAILED(client->put_TransactionTimeout(100)))return {};
  // Chromium exposes the committed URL as the Value of the root document.
  // Never query an editable address bar, search a page subtree or read UIA text.
  ComPtr<IUIAutomationElement> doc;
  if(!StillForeground(job)||FAILED(client->ElementFromHandle(renderer.handle,&doc))||!doc)return {};
  CONTROLTYPEID type=0;
  if(FAILED(doc->get_CurrentControlType(&type)))return {};
  if(type!=UIA_DocumentControlTypeId){
    ComPtr<IUIAutomationCondition> isDocument;
    VARIANT value{};value.vt=VT_I4;value.lVal=UIA_DocumentControlTypeId;
    ComPtr<IUIAutomationElement> child;
    if(FAILED(client->CreatePropertyCondition(UIA_ControlTypePropertyId,value,&isDocument))||
       FAILED(doc->FindFirst(TreeScope_Children,isDocument.Get(),&child))||!child)return {};
    doc=std::move(child);
  }
  int pid=0;BOOL hidden=TRUE;BSTR id=nullptr;
  if(FAILED(doc->get_CurrentProcessId(&pid))||DWORD(pid)!=job.pid||
     FAILED(doc->get_CurrentIsOffscreen(&hidden))||hidden||FAILED(doc->get_CurrentAutomationId(&id)))return {};
  const bool root=id&&std::wstring_view(id,SysStringLen(id))==L"RootWebArea";
  SysFreeString(id);
  ComPtr<IUIAutomationValuePattern> pattern;
  if(!root||FAILED(doc->GetCurrentPatternAs(UIA_ValuePatternId,IID_PPV_ARGS(&pattern)))||!pattern||
     !StillForeground(job)||!IsWindowVisible(renderer.handle))return {};
  BSTR url=nullptr;
  if(FAILED(pattern->get_CurrentValue(&url))||!url)return {};
  const UINT length=SysStringLen(url);
  auto host=DocumentHost(std::wstring_view(url,length));
  SecureZeroMemory(url,size_t(length)*sizeof(wchar_t));SysFreeString(url);
  if(!StillForeground(job)||!IsWindowVisible(renderer.handle)||GetAncestor(renderer.handle,GA_ROOT)!=job.front)return {};
  return host;
}
static DWORD WINAPI SiteThread(void* arg){
  auto* job=static_cast<SiteProbe*>(arg);
  if(SUCCEEDED(CoInitializeEx(nullptr,COINIT_MULTITHREADED))){
    job->host=ReadDocumentHost(*job);
    CoUninitialize();
  }
  PostMessageW(job->owner,SITE_MESSAGE,0,reinterpret_cast<LPARAM>(job));
  return 0;
}
// One outstanding provider call at most. The message loop never waits on COM.
// A timeout or a newer sample releases the application-only line immediately;
// the obsolete job can only clean itself up, never annotate a later sample.
static void FinishSite(bool replied){
  if(!pendingSite||pendingLine.empty())return;
  KillTimer(windowHandle,SiteTimer);
  if(replied&&!pendingSite->host.empty()&&StillForeground(*pendingSite))
    pendingLine+=",\"siteHost\":"+JSONString(pendingSite->host);
  InterlockedExchange(&pendingSite->active,0);
  Emit(pendingLine+'}');pendingLine.clear();
}
static bool StartSite(HWND front,DWORD pid,std::string& line){
  wchar_t cls[64]{};
  if(pendingSite||!pid||GetWindow(front,GW_OWNER)||!GetClassNameW(front,cls,64)||wcscmp(cls,L"Chrome_WidgetWin_1")!=0)return false;
  if(!SetTimer(windowHandle,SiteTimer,SiteTimeout,nullptr))return false;
  auto* job=new SiteProbe{windowHandle,front,pid,GetTickCount64()+SiteTimeout,1,{}};
  HANDLE thread=CreateThread(nullptr,0,SiteThread,job,0,nullptr);
  if(!thread){KillTimer(windowHandle,SiteTimer);delete job;return false;}
  CloseHandle(thread);pendingSite=job;pendingLine=std::move(line);
  return true;
}
struct ChildProcess{DWORD parent,child=0;};
static BOOL CALLBACK FindAppChild(HWND hwnd,LPARAM value){auto* found=reinterpret_cast<ChildProcess*>(value);DWORD pid=ForegroundPid(hwnd);if(pid&&pid!=found->parent&&IsWindowVisible(hwnd)){found->child=pid;return FALSE;}return TRUE;}
static void ReadApplication(HWND hwnd,DWORD& pid){
  pid=ForegroundPid(hwnd);if(!pid){cachedPid=0;cachedName.clear();cachedId.clear();return;}
  // UWP windows may be hosted by ApplicationFrameHost. Prefer its visible app child.
  wchar_t className[128]{};GetClassNameW(hwnd,className,128);
  if(wcscmp(className,L"ApplicationFrameWindow")==0){ChildProcess child{pid};EnumChildWindows(hwnd,FindAppChild,reinterpret_cast<LPARAM>(&child));if(child.child)pid=child.child;}
  if(pid==cachedPid)return;cachedPid=pid;cachedName.clear();cachedId.clear();
  HANDLE process=OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION,FALSE,pid);if(!process)return;
  wchar_t path[32768]{};DWORD length=32768;
  if(QueryFullProcessImageNameW(process,0,path,&length)){
    std::wstring full(path,length);size_t slash=full.find_last_of(L"\\/");std::wstring exe=full.substr(slash==std::wstring::npos?0:slash+1);
    std::wstring lower=exe;for(auto& c:lower)c=towlower(c);cachedId="win32:"+UTF8(lower);cachedName=UTF8(exe);
    // Resolve friendly labels only on process switch, with a bounded resource buffer.
    DWORD ignored=0,size=GetFileVersionInfoSizeW(path,&ignored);
    if(size&&size<=1024*1024){std::vector<BYTE> bytes(size);if(GetFileVersionInfoW(path,0,size,bytes.data())){
      struct Translation{WORD language,codepage;};Translation* translations=nullptr;UINT count=0;
      if(VerQueryValueW(bytes.data(),L"\\VarFileInfo\\Translation",reinterpret_cast<void**>(&translations),&count)&&count>=sizeof(Translation)){
        wchar_t key[96]{};swprintf(key,96,L"\\StringFileInfo\\%04x%04x\\FileDescription",translations[0].language,translations[0].codepage);LPWSTR name=nullptr;UINT chars=0;
        if(VerQueryValueW(bytes.data(),key,reinterpret_cast<void**>(&name),&chars)&&name&&chars>1)cachedName=UTF8(std::wstring(name,std::min<UINT>(chars-1,256)));
      }
    }}
  }
  // Package identity distinguishes Store applications without storing installation paths.
  wchar_t appId[512]{};UINT32 idLength=512;if(GetApplicationUserModelId(process,&idLength,appId)==ERROR_SUCCESS&&idLength>1)cachedId="appx:"+UTF8(std::wstring(appId,std::min<UINT32>(idLength-1,256)));
  CloseHandle(process);
}
static void Sample(const char* reason){
  if(!configured)return;
  FinishSite(false);
  LASTINPUTINFO info{sizeof(LASTINPUTINFO),0};bool idleKnown=GetLastInputInfo(&info)!=FALSE;double idle=idleKnown?double(IdleMillis(GetTickCount(),info.dwTime))/1000:0;
  HWND front=GetForegroundWindow();DWORD pid=0;std::string name,id,title;
  if(state.mayReadApplication()&&front){ReadApplication(front,pid);name=cachedName;id=cachedId;
    if(state.mayReadTitle(idle)&&idleKnown){wchar_t caption[1025]{};int n=GetWindowTextW(front,caption,1025);if(n>0)title=UTF8(std::wstring(caption,n));}
  }
  std::string line="{\"type\":\"sample\",\"timestamp\":"+std::to_string(WallMs())+",\"monotonicMs\":"+std::to_string(GetTickCount64())+",\"idleSeconds\":"+std::to_string(idle)
    +",\"app\":{\"name\":"+JSONString(name)+",\"bundleId\":"+JSONString(id)+",\"pid\":"+std::to_string(pid)+"},\"displayState\":"+JSONString(state.displayName())
    +",\"systemState\":"+JSONString(state.sleeping?"sleeping":"awake")+",\"locked\":"+(state.locked?"true":"false")+",\"lockStateKnown\":"+(state.lockKnown?"true":"false")
    +",\"titlePermission\":"+JSONString(state.captureTitles?"granted":"not-requested")+",\"reason\":"+JSONString(reason);
  if(state.disconnected||(!idleKnown&&!state.locked&&!state.sleeping&&state.display!=0))line+=",\"state\":\"unknown\"";
  if(!title.empty())line+=",\"windowTitle\":"+JSONString(title);
  if(state.mayReadSite(idle,idleKnown,id,title)&&strcmp(reason,"stop")!=0&&strcmp(reason,"session-ending")!=0&&
     StartSite(front,pid,line))return;
  Emit(line+'}');
}
static void Stop(){Sample("stop");KillTimer(windowHandle,1);Emit("{\"type\":\"stopped\"}");PostQuitMessage(0);}
static LRESULT CALLBACK WindowProc(HWND hwnd,UINT message,WPARAM wp,LPARAM lp){
  if(message==SITE_MESSAGE){
    if(pendingSite&&reinterpret_cast<SiteProbe*>(lp)==pendingSite){FinishSite(true);delete pendingSite;pendingSite=nullptr;}
    return 0;
  }
  if(message==WM_TIMER&&wp==SiteTimer){
    if(pendingSite&&GetTickCount64()>=pendingSite->deadline)FinishSite(false);
    return 0;
  }
  if(message==WM_TIMER){RefreshLockState();Sample("heartbeat");return 0;}
  if(message==FOREGROUND_MESSAGE){InterlockedExchange(&foregroundPending,0);Sample("application-change");return 0;}
  if(message==COMMAND_MESSAGE){auto* command=reinterpret_cast<Command*>(lp);InterlockedDecrement(&pendingCommands);
    if(command->name=="configure"){state.configure(*command);configured=true;Sample("configuration");}
    else if(command->name=="sample")Sample("requested");
    else if(command->name=="request-title-permission")Emit(std::string("{\"type\":\"permission\",\"titlePermission\":\"")+(state.captureTitles?"granted":"not-requested")+"\"}");
    else if(command->name=="stop")Stop();delete command;return 0;
  }
  if(message==WM_WTSSESSION_CHANGE){
    switch(wp){case WTS_SESSION_LOCK:state.locked=true;state.lockKnown=true;Sample("lock-screen");break;
    case WTS_SESSION_UNLOCK:state.locked=false;state.lockKnown=true;Sample("unlock-screen");break;
    case WTS_CONSOLE_DISCONNECT:case WTS_REMOTE_DISCONNECT:state.disconnected=true;Sample("session-disconnect");break;
    case WTS_CONSOLE_CONNECT:case WTS_REMOTE_CONNECT:state.disconnected=false;RefreshLockState();Sample("session-connect");break;}
    return 0;
  }
  if(message==WM_POWERBROADCAST){
    if(wp==PBT_APMSUSPEND){state.sleeping=true;Sample("system-sleep");}
    else if(wp==PBT_APMRESUMEAUTOMATIC||wp==PBT_APMRESUMESUSPEND){state.sleeping=false;state.display=-1;RefreshLockState();Sample("system-wake");}
    else if(wp==PBT_POWERSETTINGCHANGE&&lp){auto* power=reinterpret_cast<POWERBROADCAST_SETTING*>(lp);if(IsEqualGUID(power->PowerSetting,SessionDisplay)&&power->DataLength>=sizeof(DWORD)){DWORD value=0;memcpy(&value,power->Data,sizeof(DWORD));state.display=value<=2?int(value):-1;Sample(value==0?"display-sleep":"display-wake");}}
    return TRUE;
  }
  if(message==WM_QUERYENDSESSION){Sample("session-ending");return TRUE;}
  if(message==WM_ENDSESSION&&wp){Stop();return 0;}
  if(message==WM_CLOSE){Stop();return 0;}
  return DefWindowProcW(hwnd,message,wp,lp);
}
static void CALLBACK ForegroundChanged(HWINEVENTHOOK,DWORD,HWND,LONG,LONG,DWORD,DWORD){if(InterlockedExchange(&foregroundPending,1)==0)PostMessageW(windowHandle,FOREGROUND_MESSAGE,0,0);}
static DWORD WINAPI InputThread(void*){
  HANDLE input=GetStdHandle(STD_INPUT_HANDLE);char buffer[1024];std::string line;bool discard=false;
  DWORD n=0;while(ReadFile(input,buffer,sizeof(buffer),&n,nullptr)&&n){for(DWORD i=0;i<n;++i){char c=buffer[i];if(c=='\n'){
    Command parsed;if(!discard&&ParseCommand(line,parsed)){
      if(InterlockedIncrement(&pendingCommands)>32)ExitProcess(4);
      auto* command=new Command(std::move(parsed));if(!PostMessageW(windowHandle,COMMAND_MESSAGE,0,reinterpret_cast<LPARAM>(command))){delete command;ExitProcess(0);}
    }line.clear();discard=false;
  }else if(!discard){if(line.size()<4096)line+=c;else{line.clear();discard=true;}}}}
  PostMessageW(windowHandle,WM_CLOSE,0,0);return 0;
}
int main(int argc,char** argv){
  // CI can exercise the actual packaged binary without collecting any user data.
  if(argc==2&&strcmp(argv[1],"--self-test")==0){
    Command c;State s;bool ok=!s.captureSites&&ParseCommand("{\"command\":\"configure\",\"captureTitles\":true,\"captureSites\":true,\"idleThreshold\":60}",c);
    s.configure(c);s.locked=true;s.lockKnown=true;s.display=1;
    ok=ok&&!s.mayReadTitle(0)&&!s.mayReadSite(0,true,"win32:chrome.exe","");
    s.locked=false;
    ok=ok&&s.mayReadTitle(1)&&!s.mayReadTitle(60)&&s.mayReadSite(1,true,"win32:chrome.exe","")&&
      DocumentHost(L"https://Example.com:443/notes?q=1")=="example.com"&&DocumentHost(L"https://127.0.0.1").empty();
    printf("{\"protocol\":1,\"platform\":\"win32\",\"selfTest\":%s}\n",ok?"true":"false");return ok?0:1;
  }
  InitializeCriticalSection(&outputLock);outputWake=CreateEventW(nullptr,FALSE,FALSE,nullptr);if(!outputWake)return 2;
  HANDLE writer=CreateThread(nullptr,0,OutputThread,nullptr,0,nullptr);if(!writer)return 2;
  WNDCLASSW cls{};cls.lpfnWndProc=WindowProc;cls.hInstance=GetModuleHandleW(nullptr);cls.lpszClassName=L"ChronicleUsageCapture";
  if(!RegisterClassW(&cls))return 2;
  // Hidden top-level window receives power broadcasts (message-only windows do not).
  windowHandle=CreateWindowExW(WS_EX_TOOLWINDOW|WS_EX_NOACTIVATE,cls.lpszClassName,L"",WS_POPUP,0,0,0,0,nullptr,nullptr,cls.hInstance,nullptr);if(!windowHandle)return 2;
  RefreshLockState();BOOL sessionRegistered=WTSRegisterSessionNotification(windowHandle,NOTIFY_FOR_THIS_SESSION);
  HPOWERNOTIFY displayNotify=RegisterPowerSettingNotification(windowHandle,&SessionDisplay,DEVICE_NOTIFY_WINDOW_HANDLE);
  HWINEVENTHOOK hook=SetWinEventHook(EVENT_SYSTEM_FOREGROUND,EVENT_SYSTEM_FOREGROUND,nullptr,ForegroundChanged,0,0,WINEVENT_OUTOFCONTEXT|WINEVENT_SKIPOWNPROCESS);
  SetTimer(windowHandle,1,5000,nullptr);
  HANDLE reader=CreateThread(nullptr,0,InputThread,nullptr,0,nullptr);if(!reader)return 2;
  Emit("{\"type\":\"ready\",\"protocol\":1}");
  MSG message;while(GetMessageW(&message,nullptr,0,0)>0){TranslateMessage(&message);DispatchMessageW(&message);}
  if(hook)UnhookWinEvent(hook);if(displayNotify)UnregisterPowerSettingNotification(displayNotify);if(sessionRegistered)WTSUnRegisterSessionNotification(windowHandle);DestroyWindow(windowHandle);
  EnterCriticalSection(&outputLock);outputClosing=true;LeaveCriticalSection(&outputLock);SetEvent(outputWake);WaitForSingleObject(writer,1000);
  // The blocking stdin reader terminates with its parent process; no orphan agent.
  CloseHandle(reader);CloseHandle(writer);return 0;
}
