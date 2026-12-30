import { Document, Page, Text, View, pdf } from "@react-pdf/renderer";
import { registerCvFonts } from "./cv-pdf";

export type InterviewPdfScorecard = {
  overallScore: number;
  band: string;
  strengths: string[];
  fixes: string[];
  practicePlan: string;
  questions: {
    question: string;
    answer: string;
    scores: { relevance: number; structure: number; specificity: number; communication: number; roleFit: number };
    strong: string;
    missing: string;
    modelAnswer: string;
  }[];
};

export async function generateInterviewPdf(scorecard: InterviewPdfScorecard, language: "en" | "ar", role: string) {
  registerCvFonts(`${window.location.origin}/fonts`);
  const ar = language === "ar";
  const align = ar ? "right" : "left";
  const blob = await pdf(
    <Document title="CV Gulf Pro mock interview scorecard" language={ar ? "ar-AE" : "en-AE"}>
      <Page
        size="A4"
        style={{
          padding: 40,
          fontFamily: ar ? ["CvArabic", "CvLatin"] : ["CvLatin", "CvArabic"],
          fontSize: ar ? 11 : 10,
          lineHeight: 1.45,
          color: "#0f172a",
        }}
      >
        <Text style={{ fontSize: 18, marginBottom: 6, textAlign: align }}>{ar ? "بطاقة تقييم المقابلة التجريبية" : "Mock interview scorecard"}</Text>
        <Text style={{ marginBottom: 10, textAlign: align }}>{role}</Text>
        <Text style={{ marginBottom: 12, textAlign: align }}>{`${scorecard.overallScore}/100 · ${scorecard.band}`}</Text>
        <Text style={{ marginBottom: 4, textAlign: align }}>{ar ? "نقاط القوة" : "Strengths"}</Text>
        {scorecard.strengths.map((item) => <Text key={item} style={{ textAlign: align }}>• {item}</Text>)}
        <Text style={{ marginTop: 8, marginBottom: 4, textAlign: align }}>{ar ? "أهم التحسينات" : "Top fixes"}</Text>
        {scorecard.fixes.map((item) => <Text key={item} style={{ textAlign: align }}>• {item}</Text>)}
        <Text style={{ marginTop: 8, marginBottom: 12, textAlign: align }}>{scorecard.practicePlan}</Text>
        {scorecard.questions.map((item, index) => (
          <View key={index} style={{ marginBottom: 12 }}>
            <Text style={{ fontSize: 12, textAlign: align }}>{`${index + 1}. ${item.question}`}</Text>
            <Text style={{ marginTop: 4, textAlign: align }}>{ar ? "إجابتك:" : "Your answer:"} {item.answer || (ar ? "[فارغة]" : "[empty]")}</Text>
            <Text style={{ marginTop: 3, textAlign: align }}>
              {`R ${item.scores.relevance} · STAR ${item.scores.structure} · E ${item.scores.specificity} · C ${item.scores.communication} · F ${item.scores.roleFit}`}
            </Text>
            <Text style={{ marginTop: 3, textAlign: align }}>{item.strong}</Text>
            <Text style={{ textAlign: align }}>{item.missing}</Text>
            <Text style={{ marginTop: 3, textAlign: align }}>{item.modelAnswer}</Text>
          </View>
        ))}
      </Page>
    </Document>,
  ).toBlob();
  return blob;
}
