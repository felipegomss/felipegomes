import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
  Link,
} from "@react-pdf/renderer";
import { contact, skillsByCategory } from "@/lib/constants";
import { jobs } from "../../data/portfolio";
import type { CvVariant } from "@/lib/applications/model";
import ptBR from "@/messages/pt-BR.json";
import en from "@/messages/en.json";

const messages: Record<string, typeof ptBR> = { "pt-BR": ptBR, en };

const s = StyleSheet.create({
  page: {
    paddingTop: 28,
    paddingBottom: 28,
    paddingHorizontal: 40,
    fontFamily: "Times-Roman",
    fontSize: 9.5,
    lineHeight: 1.22,
    color: "#000",
  },
  name: {
    fontSize: 15,
    fontFamily: "Times-Bold",
    textAlign: "center",
    marginBottom: 3,
  },
  subtitle: {
    fontSize: 9.5,
    textAlign: "center",
    marginBottom: 5,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 6,
  },
  headerCol: {
    fontSize: 9.5,
  },
  headerLabel: {
    fontFamily: "Times-Bold",
  },
  link: {
    color: "#000",
    textDecoration: "none",
  },
  sectionTitle: {
    fontSize: 10.5,
    fontFamily: "Times-BoldItalic",
    textDecoration: "underline",
    textTransform: "uppercase",
    marginTop: 6,
    marginBottom: 2,
  },
  jobBlock: {
    marginBottom: 3,
  },
  jobHeader: {
    fontFamily: "Times-Bold",
    fontSize: 9.5,
  },
  bullet: {
    fontSize: 9.5,
    marginLeft: 14,
    marginBottom: 0,
    textIndent: -9,
    paddingLeft: 9,
  },
  eduLine: {
    fontSize: 9.5,
    marginBottom: 1,
  },
  skillLine: {
    fontSize: 9.5,
    marginBottom: 1,
  },
  skillLabel: {
    fontFamily: "Times-Bold",
  },
  summary: {
    fontSize: 9.5,
    marginBottom: 2,
  },
});

const categoryKeys = Object.keys(skillsByCategory) as (keyof typeof skillsByCategory)[];

/** Bullets de uma experiência: os escolhidos pela variante (na ordem dela) ou todos. */
function bulletNumbers(key: string, count: number, variant?: CvVariant): number[] {
  const picked = variant?.bullets?.[key];
  if (!picked) return Array.from({ length: count }, (_, j) => j + 1);
  return picked.filter((n) => Number.isInteger(n) && n >= 1 && n <= count);
}

function skillList(key: (typeof categoryKeys)[number], variant?: CvVariant): readonly string[] {
  const custom = variant?.skills?.[key];
  return custom && custom.length > 0 ? custom : skillsByCategory[key];
}

/**
 * CV em PDF. Sem `variant` é o CV padrão do site. Com `variant` (uma vaga
 * específica), troca subtítulo, adiciona resumo, escolhe/ordena bullets e
 * reordena skills; o texto dos bullets continua sendo o do site.
 */
export function CvDocument({ locale, variant }: { locale: string; variant?: CvVariant }) {
  const msg = messages[locale] || messages["pt-BR"];
  const sidebar = msg.sidebar;
  const exp = msg.experience;
  const sk = msg.skills;

  return (
    <Document title={`${contact.shortName} · CV`} author={contact.name}>
      <Page size="A4" style={s.page}>
        <Text style={s.name}>{contact.shortName}</Text>
        <Text style={s.subtitle}>{variant?.subtitle || sidebar.subtitle}</Text>

        <View style={s.header}>
          <View style={s.headerCol}>
            <Text>
              <Text style={s.headerLabel}>Email: </Text>
              <Link src={`mailto:${sidebar.email}`} style={s.link}>
                {sidebar.email}
              </Link>
            </Text>
            <Text>
              <Text style={s.headerLabel}>Phone: </Text>
              {contact.phone}
            </Text>
            <Text>
              <Text style={s.headerLabel}>Location: </Text>
              {sidebar.location}
            </Text>
          </View>
          <View style={s.headerCol}>
            <Text>
              <Text style={s.headerLabel}>Website: </Text>
              <Link src="https://lfng.dev" style={s.link}>
                lfng.dev
              </Link>
            </Text>
            <Text>
              <Text style={s.headerLabel}>LinkedIn: </Text>
              <Link src={`https://${contact.linkedin}`} style={s.link}>
                {contact.linkedin}
              </Link>
            </Text>
            <Text>
              <Text style={s.headerLabel}>GitHub: </Text>
              <Link src={`https://${contact.github}`} style={s.link}>
                {contact.github}
              </Link>
            </Text>
          </View>
        </View>

        {variant?.summary ? <Text style={s.summary}>{variant.summary}</Text> : null}

        <Text style={s.sectionTitle}>{exp.title}</Text>
        {jobs.map((job, i) => {
          const data = exp[job.key as keyof typeof exp] as Record<string, string>;
          const numbers = bulletNumbers(job.key, job.count, variant);
          if (variant?.bullets?.[job.key] && numbers.length === 0) return null;
          return (
            <View key={i} style={s.jobBlock} wrap={false}>
              <Text style={s.jobHeader}>
                {data.role} · {job.company}
                {data.location ? ` · ${data.location}` : ""} · {data.period}
              </Text>
              {numbers.map((n) => (
                <Text key={n} style={s.bullet}>
                  •  {data[`h${n}`]}
                </Text>
              ))}
            </View>
          );
        })}

        <Text style={s.sectionTitle}>{sidebar.education}</Text>
        <Text style={s.eduLine}>
          <Text style={s.skillLabel}>{sidebar.mba}</Text> · {sidebar.mbaInstitution} · {sidebar.mbaStatus}
        </Text>
        <Text style={s.eduLine}>
          <Text style={s.skillLabel}>{sidebar.degree}</Text> · {sidebar.degreeInstitution} · {sidebar.degreeStatus} · {sidebar.degreeCr}
        </Text>

        <Text style={s.sectionTitle}>{sk.title}</Text>
        {categoryKeys.map((key) => (
          <Text key={key} style={s.skillLine}>
            <Text style={s.skillLabel}>{sk[key]}: </Text>
            {skillList(key, variant).join(", ")}
          </Text>
        ))}
        <Text style={s.skillLine}>
          <Text style={s.skillLabel}>{sk.languages}: </Text>
          {sk.portuguese} ({sk.native}), {sk.english} (B2 · EF SET)
        </Text>
      </Page>
    </Document>
  );
}
