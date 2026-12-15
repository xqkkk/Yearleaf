"""Synthetic offline tests for precise PE patching and generated icon freshness."""
import importlib.util
from pathlib import Path
import struct
import unittest
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parent.parent

def load(name):
    spec=importlib.util.spec_from_file_location(name,Path(__file__).with_name(name+'.py'))
    module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module);return module
icons=load('icon_resources')
fixture=load('icon_test_fixture')
names=load('release_resources')


class IconResourceTests(unittest.TestCase):
    def setUp(self):
        self.original=fixture.synthetic_pe()
        self.ico=(ROOT/'assets/branding/chronicle.ico').read_bytes()

    def test_generated_three_platform_assets_are_current(self):
        self.assertEqual(len(icons.verify_generated_icons(ROOT)['icoSha256']),64)

    def test_tray_artwork_at_each_scale(self):
        windows = icons.parse_ico(self.ico)
        for scale, suffix in [(1, ''), (2, '@2x'), (3, '@3x')]:
            size = scale * 16
            self.assertEqual((ROOT / f'styles/yearleafTray{suffix}.png').read_bytes(),
                             windows[size, size][1])
        for size, suffix in [(18, ''), (36, '@2x')]:
            pixels = icons.png_pixels((ROOT / f'styles/trayTemplate{suffix}.png').read_bytes())
            self.assertEqual(struct.unpack_from('>II', pixels), (size, size))
            for channel in range(3):
                self.assertFalse(any(pixels[8 + channel::4]))
            self.assertEqual((min(pixels[11::4]), max(pixels[11::4])), (0, 255))

    def test_android_foreground_stays_in_safe_circle(self):
        res = ROOT / 'mobile/android/app/src/main/res'
        for density in ('mdpi', 'hdpi', 'xhdpi', 'xxhdpi', 'xxxhdpi'):
            pixels = icons.png_pixels((res / f'mipmap-{density}/ic_launcher_foreground.png').read_bytes())
            width, height = struct.unpack_from('>II', pixels)
            self.assertEqual(width, height)
            # Check filled pixel centres against the 66dp safe circle on a 108dp canvas.
            radius_sq = max((i % width + .5 - width / 2) ** 2 + (i // width + .5 - width / 2) ** 2
                            for i, alpha in enumerate(pixels[11::4]) if alpha >= 128)
            self.assertLessEqual(radius_sq, (width * 33 / 108) ** 2, density)

    def test_android_notification_and_themed_icon_share_the_monochrome_path(self):
        res = ROOT / 'mobile/android/app/src/main/res/drawable'
        android = '{http://schemas.android.com/apk/res/android}'
        source = ElementTree.parse(ROOT / 'assets/branding/chronicle.svg')
        mark = source.find(".//*[@id='monochrome']").attrib['d']
        for name, size in [('ic_stat_chronicle', 24), ('ic_launcher_monochrome', 108)]:
            vector = ElementTree.parse(res / (name + '.xml')).getroot()
            self.assertEqual(vector.attrib[android + 'width'], f'{size}dp')
            path = vector.find('group/path')
            self.assertEqual(path.attrib[android + 'pathData'], mark)
            self.assertEqual(path.attrib[android + 'fillType'], 'evenOdd')

    def test_patch_preserves_program_bytes_and_other_resources(self):
        result=icons.replace_pe_icons(self.original,self.ico)
        before,after=icons.pe_resources(self.original),icons.pe_resources(result)
        self.assertEqual(len(result),len(self.original))
        self.assertNotEqual(result,self.original)
        self.assertEqual(result[:512],self.original[:512])
        self.assertEqual(set(before),set(after))
        expected=icons.parse_ico(self.ico)
        for key,(start,size,_) in after.items():
            if key[0]==3:
                dimension=[16,32,48,256][key[1]-1]
                self.assertEqual(result[start:start+size],expected[(dimension,dimension)][1])
            elif key[0]==16:
                self.assertEqual(result[start:start+size],fixture.synthetic_version_info())
        self.assertEqual(result,icons.replace_pe_icons(self.original,self.ico))

    def test_oversize_icon_fails_instead_of_moving_pe_sections(self):
        data=bytearray(self.original)
        _,_,entry=icons.pe_resources(data)[(3,1,1033)]
        struct.pack_into('<I',data,entry+4,10)
        with self.assertRaisesRegex(ValueError,'capacity'):
            icons.replace_pe_icons(data,self.ico)

    def test_signed_pe_is_never_silently_unsigned(self):
        data=bytearray(self.original)
        struct.pack_into('<II',data,152+112+32,256,100)
        with self.assertRaisesRegex(ValueError,'signed'):
            icons.replace_pe_icons(data,self.ico)

    def test_cyclic_and_overlapping_pe_resources_fail_closed(self):
        data=bytearray(self.original)
        struct.pack_into('<I',data,512+20,0x80000000)
        with self.assertRaisesRegex(ValueError,'Cyclic'):
            icons.replace_pe_icons(data,self.ico)
        data=bytearray(self.original)
        a=icons.pe_resources(data)[(3,1,1033)]
        b=icons.pe_resources(data)[(16,1,1033)]
        struct.pack_into('<I',data,b[2],4096+a[0]-512)
        with self.assertRaisesRegex(ValueError,'Overlapping'):
            icons.replace_pe_icons(data,self.ico)


class VersionStringTests(unittest.TestCase):
    """Explorer/Task Manager names: only listed StringFileInfo values change, in place."""
    def setUp(self):
        self.original=icons.replace_pe_icons(fixture.synthetic_pe(),(ROOT/'assets/branding/chronicle.ico').read_bytes())
        self.strings=names.WINDOWS_VERSION_STRINGS

    def test_official_names_replace_only_the_name_fields(self):
        self.assertEqual(self.strings,{'FileDescription':'岁时 Yearleaf','ProductName':'Yearleaf',
                                       'InternalName':'Yearleaf','OriginalFilename':'Yearleaf.exe'})
        result=icons.replace_pe_version_strings(self.original,self.strings)
        before,after=icons.read_version_strings(self.original),icons.read_version_strings(result)
        self.assertEqual(before,dict(fixture.VERSION_STRINGS))
        self.assertEqual(after,{**before,**self.strings})
        self.assertEqual((after['FileVersion'],after['ProductVersion'],after['CompanyName']),('44.4.5','44.4.5','Synthetic Runtime Inc.'))
        self.assertEqual(len(result),len(self.original))
        old,new=icons.pe_resources(self.original),icons.pe_resources(result)
        self.assertEqual(set(old),set(new))
        for key,(start,size,_) in old.items():
            if key[0]!=16:
                self.assertEqual(result[start:start+size],self.original[start:start+size])
        version=[key for key in old if key[0]==16][0]
        self.assertLessEqual(new[version][1],old[version][1])
        # 固定版本号块（VS_FIXEDFILEINFO）原样保留。
        self.assertEqual(icons.parse_version_info(result[new[version][0]:new[version][0]+new[version][1]])['value'],
                         icons.parse_version_info(self.original[old[version][0]:old[version][0]+old[version][1]])['value'])
        self.assertEqual(icons.replace_pe_version_strings(result,self.strings),result)
        record=icons.version_patch_record(self.original,result,self.strings)
        self.assertEqual((record['allowedResourceTypes'],record['byteLengthUnchanged'],record['strings']),([16],True,self.strings))

    def test_growing_or_unknown_strings_fail_closed(self):
        with self.assertRaisesRegex(ValueError,'capacity'):
            icons.replace_pe_version_strings(self.original,{'ProductName':'S'*400})
        with self.assertRaisesRegex(ValueError,'Missing version strings'):
            icons.replace_pe_version_strings(self.original,{'NotAField':'Yearleaf'})
        with self.assertRaisesRegex(ValueError,'Invalid version strings'):
            icons.replace_pe_version_strings(self.original,{'ProductName':'bad\0name'})

    def test_malformed_version_resource_is_refused(self):
        data=bytearray(self.original)
        start,size,_=icons.pe_resources(data)[(16,1,1033)]
        data[start+6:start+8]=b'X\0'
        with self.assertRaises(ValueError):
            icons.replace_pe_version_strings(bytes(data),self.strings)
        data=bytearray(self.original)
        struct.pack_into('<H',data,start,size+8)
        with self.assertRaises(ValueError):
            icons.read_version_strings(bytes(data))


if __name__=='__main__':unittest.main()
