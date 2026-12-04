# Gives the Start menu shortcut "Otterdeck" the AppUserModelID of Otterdeck's browser window
# (e.g. "Chrome.127.0.0.1_/"). Windows then groups the window under this shortcut: its icon in the
# taskbar, and pinning pins Otterdeck instead of the browser. Does nothing if it is already set.
#   powershell -ExecutionPolicy Bypass -File bin\shortcut-appid.ps1 -AppId "Chrome.127.0.0.1_/"
param([Parameter(Mandatory = $true)][string]$AppId, [string]$Lnk = (Join-Path ([Environment]::GetFolderPath('Programs')) 'Otterdeck.lnk'))
if (-not (Test-Path -LiteralPath $Lnk)) { exit 0 }

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class OtterLink {
  [StructLayout(LayoutKind.Sequential, Pack = 4)] public struct PROPERTYKEY { public Guid fmtid; public uint pid; }
  [StructLayout(LayoutKind.Explicit)] public struct PROPVARIANT { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr p; [FieldOffset(16)] public IntPtr p2; }
  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore { int GetCount(out uint c); int GetAt(uint i, out PROPERTYKEY k); int GetValue(ref PROPERTYKEY k, out PROPVARIANT v); int SetValue(ref PROPERTYKEY k, ref PROPVARIANT v); int Commit(); }
  [ComImport, Guid("0000010b-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPersistFile { int GetClassID(out Guid g); [PreserveSig] int IsDirty(); void Load([MarshalAs(UnmanagedType.LPWStr)] string f, uint mode); void Save([MarshalAs(UnmanagedType.LPWStr)] string f, bool remember); void SaveCompleted([MarshalAs(UnmanagedType.LPWStr)] string f); void GetCurFile([MarshalAs(UnmanagedType.LPWStr)] out string f); }
  [ComImport, Guid("00021401-0000-0000-C000-000000000046")] class ShellLink { }
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PROPVARIANT v);

  static PROPERTYKEY Key() { return new PROPERTYKEY { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 }; }

  /** Returns true when it changed the shortcut. */
  public static bool SetAppId(string lnk, string id) {
    object link = new ShellLink();
    ((IPersistFile)link).Load(lnk, 2 /* STGM_READWRITE */);
    IPropertyStore store = (IPropertyStore)link;
    PROPERTYKEY k = Key();
    PROPVARIANT cur;
    store.GetValue(ref k, out cur);
    string now = cur.vt == 31 ? Marshal.PtrToStringUni(cur.p) : null;
    PropVariantClear(ref cur);
    if (now == id) return false;
    PROPVARIANT v = new PROPVARIANT { vt = 31, p = Marshal.StringToCoTaskMemUni(id) };
    store.SetValue(ref k, ref v);
    store.Commit();
    PropVariantClear(ref v);
    ((IPersistFile)link).Save(lnk, true);
    return true;
  }
}
"@
if ([OtterLink]::SetAppId($Lnk, $AppId)) { Write-Output "AppUserModelID gesetzt: $AppId" } else { Write-Output 'unveraendert' }
