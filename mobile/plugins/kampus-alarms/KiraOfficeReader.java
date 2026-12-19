package app.kampusone.alarms;

import java.io.*;
import java.util.*;
import java.util.zip.*;
import javax.xml.parsers.SAXParserFactory;
import org.xml.sax.*;
import org.xml.sax.helpers.DefaultHandler;

/** Read only document body, shared strings and cell values. Never evaluate formulas or relationships. */
final class KiraOfficeReader {
  private final StringBuilder text = new StringBuilder();
  private final List<String> strings = new ArrayList<>();
  private int budget = 24 * 1024 * 1024;
  private static final int LIMIT = 160000;

  String read(File file, boolean word) throws Exception {
    if (file.length() > 16 * 1024 * 1024) throw new IOException("Choose a file under 16 MB.");
    try (ZipFile zip = new ZipFile(file)) {
      if (zip.size() > 4096) throw new IOException("Export a smaller document.");
      if (word) parse(zip, "word/document.xml", 0);
      else {
        parse(zip, "xl/sharedStrings.xml", 1);
        List<String> sheets = new ArrayList<>();
        Enumeration<? extends ZipEntry> entries = zip.entries();
        while (entries.hasMoreElements()) {
          String name = entries.nextElement().getName();
          if (name.matches("xl/worksheets/sheet[0-9]{1,5}\\.xml")) sheets.add(name);
        }
        Collections.sort(sheets, (a,b) -> a.length() == b.length() ? a.compareTo(b) : a.length() - b.length());
        for (String sheet : sheets) {
          int original = text.length();
          text.append("\n[").append(sheet.substring(14,sheet.length()-4)).append("]\n");
          int start = text.length();
          parse(zip, sheet, 2);
          if (text.substring(start).trim().isEmpty()) text.setLength(original);
        }
      }
    }
    String result = text.toString().trim();
    if (result.isEmpty()) throw new IOException("No readable text found. Try a PDF export.");
    return result;
  }

  private void parse(ZipFile zip, String name, int kind) throws Exception {
    ZipEntry entry = zip.getEntry(name);
    if (entry == null) return;
    if (entry.getSize() < 0 || entry.getSize() > budget) throw new IOException("This file is too large. Export fewer pages or rows.");
    // UTF-8 only, and no document type declarations, entities or external resources.
    byte[] bytes = new byte[(int)entry.getSize()];
    budget -= bytes.length;
    try (DataInputStream stream = new DataInputStream(zip.getInputStream(entry))) {
      stream.readFully(bytes);
      if (stream.read()!=-1) throw new IOException("Invalid Office archive.");
    }
    String xml = new String(bytes, "UTF-8");
    if (xml.indexOf('\0') >= 0 || xml.contains("<!DOCTYPE") || xml.contains("<!ENTITY"))
      throw new IOException("Unsupported Office file. Export as PDF or CSV.");
    SAXParserFactory f = SAXParserFactory.newInstance();
    f.setNamespaceAware(true);
    f.newSAXParser().parse(new InputSource(new StringReader(xml)), new DefaultHandler() {
      final StringBuilder value = new StringBuilder();
      boolean capture, shared;
      String address;
      int depth;
      @Override public InputSource resolveEntity(String a, String b) throws SAXException {throw new SAXException("External reference");}
      @Override public void startElement(String uri,String tag,String raw,Attributes a) throws SAXException {
        if (++depth > 128) throw new SAXException("Nested file");
        if ("c".equals(tag) || "si".equals(tag)) {
          value.setLength(0); shared="s".equals(a.getValue("t")); address=a.getValue("r");
        }
        if ("t".equals(tag) || ("v".equals(tag) && kind==2)) capture=true;
        if (kind==0 && ("br".equals(tag)||"tab".equals(tag))) text.append(" ");
      }
      @Override public void characters(char[] c,int start,int length)throws SAXException {
        if (capture) (kind==0?text:value).append(c,start,length);
        if (value.length()>LIMIT || text.length()>LIMIT) throw new SAXException("Too much text");
      }
      @Override public void endElement(String uri,String tag,String raw)throws SAXException {
        depth--;
        if ("t".equals(tag) || "v".equals(tag)) capture=false;
        if (kind==0 && "p".equals(tag)) text.append('\n');
        if (kind==1 && "si".equals(tag)) {
          if (strings.size()>=100000) throw new SAXException("Too many cells");
          strings.add(value.toString());
        }
        if (kind==2 && "c".equals(tag) && value.length()>0) {
          if (address!=null) text.append(address).append('=');
          text.append(shared?strings.get(Integer.parseInt(value.toString().trim())):value.toString()).append('\t');
        }
        if (kind==2 && "row".equals(tag)) text.append('\n');
        if (text.length()>LIMIT) throw new SAXException("Too much text");
      }
    });
  }
}
