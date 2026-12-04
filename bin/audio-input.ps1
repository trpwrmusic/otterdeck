# Microphones for Claude Code's voice mode. Claude Code always records from the Windows default
# input device, so choosing a microphone in Otterdeck means making it the default.
#   powershell -ExecutionPolicy Bypass -File bin\audio-input.ps1                 -> JSON list
#   powershell -ExecutionPolicy Bypass -File bin\audio-input.ps1 -Default <id>   -> sets it, then the list
# -Flow render works on output devices instead (only used by tests).
param([string]$Default = '', [ValidateSet('capture', 'render')][string]$Flow = 'capture')
[Console]::OutputEncoding = [Text.Encoding]::UTF8

Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class OtterAudio {
  [StructLayout(LayoutKind.Sequential, Pack = 4)] public struct PROPERTYKEY { public Guid fmtid; public uint pid; }
  [StructLayout(LayoutKind.Explicit)] public struct PROPVARIANT { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr p; [FieldOffset(16)] public IntPtr p2; }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore { int GetCount(out uint c); int GetAt(uint i, out PROPERTYKEY k); int GetValue(ref PROPERTYKEY k, out PROPVARIANT v); int SetValue(ref PROPERTYKEY k, ref PROPVARIANT v); int Commit(); }
  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDevice { int Activate(ref Guid iid, int ctx, IntPtr p, [MarshalAs(UnmanagedType.IUnknown)] out object o); int OpenPropertyStore(int access, out IPropertyStore store); int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id); int GetState(out int state); }
  [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceCollection { int GetCount(out uint n); int Item(uint i, out IMMDevice d); }
  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IMMDeviceEnumerator { int EnumAudioEndpoints(int flow, int mask, out IMMDeviceCollection c); int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice d); int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice d); }
  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }
  // Undocumented but stable since Windows 7; the sound settings use it to set the default device.
  [ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPolicyConfig {
    int GetMixFormat(); int GetDeviceFormat(); int ResetDeviceFormat(); int SetDeviceFormat(); int GetProcessingPeriod();
    int SetProcessingPeriod(); int GetShareMode(); int SetShareMode(); int GetPropertyValue(); int SetPropertyValue();
    int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
  }
  [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")] class PolicyConfigClient { }
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PROPVARIANT v);

  public class Device { public string id; public string name; public bool isDefault; }

  public static List<Device> List(int flow) {
    var e = (IMMDeviceEnumerator)new MMDeviceEnumerator();
    IMMDevice def; string defId = null;
    if (e.GetDefaultAudioEndpoint(flow, 0, out def) == 0) def.GetId(out defId);
    IMMDeviceCollection c; e.EnumAudioEndpoints(flow, 1 /* active */, out c);
    uint n; c.GetCount(out n);
    var list = new List<Device>();
    var key = new PROPERTYKEY { fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 };
    for (uint i = 0; i < n; i++) {
      IMMDevice d; c.Item(i, out d);
      string id; d.GetId(out id);
      IPropertyStore s; d.OpenPropertyStore(0, out s);
      PROPVARIANT v; s.GetValue(ref key, out v);
      string name = v.vt == 31 ? Marshal.PtrToStringUni(v.p) : id;
      PropVariantClear(ref v);
      list.Add(new Device { id = id, name = name, isDefault = id == defId });
    }
    return list;
  }

  // Console and multimedia, like the Windows sound settings; communications stays as it is.
  public static void SetDefault(string id) {
    var p = (IPolicyConfig)new PolicyConfigClient();
    Marshal.ThrowExceptionForHR(p.SetDefaultEndpoint(id, 0));
    Marshal.ThrowExceptionForHR(p.SetDefaultEndpoint(id, 1));
  }
}
"@

$flowId = if ($Flow -eq 'render') { 0 } else { 1 }
if ($Default) { [OtterAudio]::SetDefault($Default) }
$out = @([OtterAudio]::List($flowId) | ForEach-Object { [ordered]@{ id = $_.id; name = $_.name; default = $_.isDefault } })
ConvertTo-Json -InputObject $out -Compress
