// Templat PDF eskalasi: urutan waktu, tahap tertunda, tujuan, permintaan tindak lanjut
import { Document, Page, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";
import type { escalationContent } from "./escalation";

const s = StyleSheet.create({
  page: { padding: 48, fontSize: 10, fontFamily: "Helvetica", lineHeight: 1.4 },
  title: { fontSize: 16, fontFamily: "Helvetica-Bold", marginBottom: 4 },
  status: { fontFamily: "Helvetica-Bold", marginBottom: 12 },
  heading: { fontSize: 12, fontFamily: "Helvetica-Bold", marginTop: 14, marginBottom: 4 },
  row: { flexDirection: "row", paddingVertical: 3, borderBottomWidth: 0.5, borderBottomColor: "#bbbbbb" },
  label: { width: 130 },
  time: { width: 115 },
  stage: { width: 140 },
  who: { width: 60 },
  grow: { flex: 1 },
  bold: { fontFamily: "Helvetica-Bold" },
  footer: { position: "absolute", bottom: 24, left: 48, right: 48, fontSize: 8, color: "#555555" },
});

const words = (code: string) => code.charAt(0).toUpperCase() + code.slice(1).toLowerCase().replaceAll("_", " ");
const wib = (d: Date) => `${new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(d)} WIB`;

export function renderEscalationPdf(c: Awaited<ReturnType<typeof escalationContent>>) {
  const facts: [string, string][] = [
    ["Nomor resi", c.receipt], ["Layanan", c.serviceCode], ["Kode wilayah", c.regionCode], ["Tujuan", c.destination],
  ];
  const delay: [string, string][] = [
    ["Tahap", words(c.stage)], ["Mulai", wib(c.startedAt)], ["Target", c.target],
    ...(c.dueAt ? [["Tenggat", wib(c.dueAt)] as [string, string]] : []),
    ["Keterlambatan", `${c.overdueMinutes ?? 0} menit jam kantor${c.endedAt ? ", tahap sudah berakhir" : ""}`],
  ];
  const table = (rows: [string, string][]) => rows.map(([k, v]) => (
    <View key={k} style={s.row}><Text style={s.label}>{k}</Text><Text style={s.grow}>{v}</Text></View>
  ));
  return renderToBuffer(
    <Document title={`Permintaan tindak lanjut ${c.receipt}`} author="Runutera">
      <Page size="A4" style={s.page}>
        <Text style={s.title}>Permintaan tindak lanjut keterlambatan</Text>
        <Text style={s.status}>{c.approved ? "Disetujui petugas" : "DRAF: belum disetujui petugas, jangan dikirim"}</Text>
        {table(facts)}
        <Text style={s.heading}>Tahap tertunda</Text>
        {table(delay)}
        <Text style={s.heading}>Urutan waktu (riwayat terverifikasi)</Text>
        <View style={[s.row, s.bold]}>
          <Text style={s.time}>Waktu</Text><Text style={s.stage}>Tahap</Text><Text style={s.who}>Pelaku</Text><Text style={s.grow}>Keterangan</Text>
        </View>
        {c.events.map((e) => (
          <View key={e.seq} style={s.row} wrap={false}>
            <Text style={s.time}>{wib(e.occurredAt)}</Text>
            <Text style={s.stage}>{words(e.stage)}</Text>
            <Text style={s.who}>{words(e.actorRole)}</Text>
            <Text style={s.grow}>{words(e.reasonCode)}{e.destinationCode ? ` (tujuan: ${e.destinationCode})` : ""}</Text>
          </View>
        ))}
        <Text style={s.heading}>Permintaan tindak lanjut</Text>
        <Text>{c.followUp}</Text>
        <Text style={s.footer} fixed>Dicetak {wib(c.printedAt)} dari riwayat yang lolos verifikasi. Tidak memuat identitas pemohon.</Text>
      </Page>
    </Document>,
  );
}
