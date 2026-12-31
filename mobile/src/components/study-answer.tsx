import { Fragment, memo, type ReactNode } from "react";
import { Linking, Platform, ScrollView, Text, View } from "react-native";
import { useToast } from "@/src/components/toast";
import { postTokens } from "@/src/lib/post-rich-text";
import { useAppearance } from "@/src/lib/appearance";

import {inlineRuns, parseBarChart, tableAt, type BarChart} from "@/src/lib/kira-blocks";
import { equationRows, splitMath, mathToPlain } from "@/src/lib/kira-math";

function MathBlock({ value, selectable }: { value: string; selectable: boolean }) {
  return <View>{equationRows(value).map((row, i) => <Equation selectable={selectable} value={row} key={i} />)}</View>;
}

function Equation({ value, selectable }: { value: string; selectable: boolean }) {
  const { theme } = useAppearance();
  const segments = splitMath(value);
  const mathText = {
    color: theme.text,
    fontFamily: theme.font.semibold,
    fontSize: 16,
    lineHeight: 23,
  };

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={mathToPlain(value)}
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        gap: 4,
        marginVertical: 8,
        paddingVertical: 2,
      }}
    >
      {segments.map((segment, index) =>
        segment.kind === "fraction" ? (
          <View
            key={"fraction-" + index}
            style={{
              maxWidth: "100%",
              minWidth: 34,
              marginHorizontal: 3,
              alignItems: "stretch",
              justifyContent: "center",
            }}
          >
            <Text selectable={selectable} style={{ ...mathText, textAlign: "center", fontSize: 15 }}>
              {segment.numerator}
            </Text>
            <View style={{ height: 1, backgroundColor: theme.text, marginVertical: 2 }} />
            <Text selectable={selectable} style={{ ...mathText, textAlign: "center", fontSize: 15 }}>
              {segment.denominator}
            </Text>
          </View>
        ) : (
          <Text key={"math-" + index} selectable={selectable} style={mathText}>
            {segment.value}
          </Text>
        ),
      )}
    </View>
  );
}

function AnswerChart({chart}:{chart:BarChart}) {
  const {theme}=useAppearance();
  const max=Math.max(...chart.items.map(item=>item.value)) || 1;
  return (
    <View style={{borderWidth:1,borderColor:theme.border,borderRadius:18,padding:16,gap:14,marginVertical:12,backgroundColor:theme.surface}}>
      <Text accessibilityRole="header" style={{fontFamily:theme.font.bold,color:theme.text,fontSize:16}}>{chart.title}</Text>
      {chart.items.map(({label,value},index)=>(
        <View key={index} style={{gap:6}} accessible accessibilityLabel={label+" "+value}>
          <View style={{flexDirection:"row",gap:8}}>
            <Text style={{fontFamily:theme.font.body,color:theme.text,flex:1}}>{label}</Text>
            <Text style={{fontFamily:theme.font.semibold,color:theme.accentText}}>{value.toLocaleString()}</Text>
          </View>
          <View style={{height:9,backgroundColor:theme.surfaceMuted,borderRadius:5}}>
            <View style={{height:9,borderRadius:5,width:(value/max*100+"%") as `${number}%`,backgroundColor:theme.brand}}/>
          </View>
        </View>
      ))}
    </View>
  );
}

/** Text formatting and validated HTTP(S) links; never render model HTML. */
export const StudyAnswer = memo(function StudyAnswer({ value, compact=false, color, selectable=true }: { selectable?: boolean; value?: string | null; compact?:boolean; color?:string | undefined }) {
  const { theme } = useAppearance();
  const answer = typeof value === "string" ? value : "";
  const toast = useToast();
  const base = { fontFamily: theme.font.body, color: color ?? theme.text, fontSize: compact?15:16, lineHeight:compact?22:26 };
  const links = (text: string) => postTokens(text.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1: $2')).map((token,index) => token.kind === 'link' ? <Text key={index} accessibilityRole="link" style={{color:theme.accentText,textDecorationLine:'underline'}} onPress={()=>void Linking.openURL(token.target!).catch(()=>toast('This link could not open.','error'))}>{token.text}</Text> : token.text);

  const inline = (line: string): ReactNode[] =>
    inlineRuns(line).map((part,index)=>{
      const emphasis = /^(\*{1,3}|_{1,3})(.+)\1$/.exec(part);
      if (emphasis) {
        const n=emphasis[1]!.length;
        const value=emphasis[2]!.replace(/\$([^$\n]+)\$|\\\((.*?)\\\)/g, (_, first, second) => mathToPlain(first ?? second));
        return <Text key={index} style={{fontFamily:n>1?theme.font.bold:theme.font.body,fontStyle:n===2?"normal":"italic"}}>{links(value)}</Text>;
      }

      if (part.length >= 2 && part.charCodeAt(0) === 96 && part.charCodeAt(part.length - 1) === 96) {
        return (
          <Text
            key={index}
            style={{
              fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
              fontSize: 14,
              backgroundColor: theme.surfaceMuted,
            }}
          >
            {part.slice(1, -1)}
          </Text>
        );
      }

      const dollarMath = part.length>2 && part.startsWith("$") && part.endsWith("$");
      const size=dollarMath&&!part.startsWith("$$")?1:2;
      const parenMath = (part.startsWith("\\(") && part.endsWith("\\)")) || (part.startsWith("\\[") && part.endsWith("\\]"));
      if (dollarMath || parenMath) {
        return (
          <Text key={index} style={{ fontFamily: theme.font.semibold }}>
            {mathToPlain(part.slice(size,-size))}
          </Text>
        );
      }

      return <Fragment key={index}>{links(part)}</Fragment>;
    });

  const blocks: ReactNode[] = [];
  let code: string[] | null = null;
  let math: string[] | null = null;
  const codeFence = String.fromCharCode(96, 96, 96);

  const flushMath = (key: string) => {
    if (!math) return;
    const expression = math.join(" ").trim();
    if (expression) blocks.push(<MathBlock selectable={selectable} key={key} value={expression} />);
    math = null;
  };

  const lines=answer.split(/\r?\n/);
  let codeType="";
  for (let index=0;index<lines.length;index++) {
    const line=lines[index]!;
    if (!code && !math) {
      const table=tableAt(lines,index);
      if(table){
        blocks.push(<ScrollView key={"table-"+index} horizontal nestedScrollEnabled
          style={{maxWidth:"100%",marginVertical:10}} contentContainerStyle={{paddingBottom:6}}>
          <View style={{borderColor:theme.border,borderWidth:1,borderRadius:12,overflow:"hidden",backgroundColor:theme.surface}}>
            {table.rows.map((row,i)=><View key={i} style={{flexDirection:"row",backgroundColor:i===0?theme.surfaceMuted:theme.surface,borderTopWidth:i?1:0,borderColor:theme.border}}>
              {row.map((cell,j)=><Text key={j} selectable={selectable} style={{...base,color:theme.text,width:row.length===2?148:126,fontSize:14,lineHeight:21,padding:10,fontFamily:i?theme.font.body:theme.font.bold}}>{inline(cell)}</Text>)}
            </View>)}
          </View>
        </ScrollView>);
        index=table.end;
        continue;
      }
    }
    const trimmed = line.trim();

    if (trimmed.startsWith(codeFence)) {
      if (math) flushMath("math-before-code-" + index);
      if (code) {
        const chart=codeType==="chart" && parseBarChart(code.join("\n"));
        if (chart) blocks.push(<AnswerChart chart={chart} key={"chart-"+index}/>);
        else blocks.push(
          <View
            key={"code-" + index}
            style={{ padding: 14, backgroundColor: theme.surfaceMuted, borderRadius: 10, marginVertical: 10 }}
          >
            <Text
              selectable={selectable}
              style={{
                ...base,
                fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
                fontSize: 13,
                lineHeight: 21,
              }}
            >
              {code.join("\n")}
            </Text>
          </View>,
        );
        code = null;
      } else {
        codeType=trimmed.slice(3).trim().toLowerCase();
        code = [];
      }
      continue;
    }

    if (code) {
      code.push(line);
      continue;
    }

    if (!math && /^\\\(.*\\\)[.,;:]?$/.test(trimmed) && /\\[dt]?frac/.test(trimmed)) {
      blocks.push(<MathBlock selectable={selectable} key={"inline-equation-" + index} value={trimmed.slice(2).replace(/\\\)[.,;:]?$/, "")} />);
      continue;
    }

    const sameLineDollar = trimmed.match(/^\$\$(.+)\$\$[.,;:]?$/);
    const sameLineBracket = trimmed.match(/^\\\[(.+)\\\][.,;:]?$/);
    if (sameLineDollar || sameLineBracket) {
      if (math) flushMath("math-before-inline-" + index);
      blocks.push(
        <MathBlock selectable={selectable} key={"math-inline-" + index} value={(sameLineDollar?.[1] ?? sameLineBracket?.[1] ?? "").trim()} />,
      );
      continue;
    }

    if (trimmed === "$$" || trimmed === "\\[" || trimmed === "\\]") {
      if (math) flushMath("math-" + index);
      else math = [];
      continue;
    }

    if (!math && (trimmed.startsWith("$$") || trimmed.startsWith("\\["))) {
      math = [trimmed.slice(2)];
      continue;
    }
    if (math) {
      if (/(?:\$\$|\\\])[.,;:]?$/.test(trimmed)) {
        math.push(trimmed.replace(/(?:\$\$|\\\])[.,;:]?$/, ""));
        flushMath("math-" + index);
        continue;
      }
      math.push(line);
      continue;
    }

    if (/^\\(?:frac|sqrt|int|sum|lim|begin|dfrac|tfrac|boxed|prod|vec|Delta)\b/.test(trimmed)) {
      blocks.push(<MathBlock selectable={selectable} key={"expression-"+index} value={trimmed}/>);
      continue;
    }
    if (/^(?:---+|\*\*\*+)$/.test(trimmed)) {
      blocks.push(<View key={index} style={{marginVertical:10,height:1,backgroundColor:theme.border}}/>);
      continue;
    }
    if (!trimmed) {
      blocks.push(<View key={index} style={{ height: 9 }} />);
      continue;
    }

    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    const list = line.match(/^\s*(?:[-*•]|(\d+)\.)\s+(.+)$/);

    if (heading) {
      blocks.push(
        <Text
          key={index}
          selectable={selectable}
          style={{
            ...base,
            fontFamily: theme.font.semibold,
            fontSize: heading[1]?.length === 1 ? 21 : 18,
            lineHeight: 29,
            marginTop: 12,
            marginBottom: 6,
          }}
        >
          {inline(heading[2] ?? "")}
        </Text>,
      );
      continue;
    }

    if (list) {
      blocks.push(
        <View key={index} style={{ flexDirection: "row", gap: 10, marginVertical: 3 }}>
          <Text style={{ ...base, color: theme.brand, minWidth: 17 }}>{list[1] ? list[1] + "." : "•"}</Text>
          <Text selectable={selectable} style={{ ...base, flex: 1 }}>
            {inline(list[2] ?? "")}
          </Text>
        </View>,
      );
      continue;
    }

    blocks.push(
      <Text key={index} selectable={selectable} style={base}>
        {inline(line)}
      </Text>,
    );
  }

  if (math) flushMath("unfinished-math");
  if (code) {
    blocks.push(
      <Text key="unfinished-code" selectable={selectable} style={base}>
        {code.join("\n")}
      </Text>,
    );
  }

  return <View style={{maxWidth:"100%"}}>{blocks}</View>;
});
