import styles from "./SectionHeader.module.css";
export default function SectionHeader() {
  return (
    <div className={styles.sectionHeader}>
      <h1>ابْنِ مساحة عملك من وحدات <span className={styles.animatedText}>مَسَار</span></h1>
      <p>
        تبدأ مساحة العمل بثلاث وحدات جاهزة للعمل، وتُضاف إليها وحدة المستفيدين
        عند الحاجة بتفعيل واحد من مدير النظام.
      </p>
    </div>
  );
}
