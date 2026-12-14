import styles from "./ModulesSection.module.css";
import SectionHeader from "./SectionHeader";
import CoreModules from "./CoreModules";

export default function ModulesSection() {
  return (
    <section id="modules">
      <div className={styles.container}>
        <SectionHeader />
        <CoreModules />
      </div>
    </section>
  );
}
