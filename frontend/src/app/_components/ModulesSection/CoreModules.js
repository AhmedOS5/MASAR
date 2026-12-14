import styles from "./CoreModules.module.css";
import { Truck, UserCheck, BarChart3, HeartHandshake } from "lucide-react";

export default function CoreModules() {
  const modules = [
    {
      title: "العمليات الميدانية",
      desc: "توزيعات المساعدات وقوائم المستلمين، ومخزون الأصناف الموزَّعة.",
      icon: <Truck size={24} />,
      badge: "أساسية",
    },
    {
      title: "الموارد البشرية",
      desc: "عقود الموظفين مع تنبيه قبل انتهائها، وطلبات الإجازات وأرصدتها.",
      icon: <UserCheck size={24} />,
      badge: "أساسية",
    },
    {
      title: "المتابعة والتقييم والتقارير",
      desc: "متابعة المهام، المؤشرات، الشكاوى، وسير التقارير.",
      icon: <BarChart3 size={24} />,
      badge: "أساسية",
    },
    {
      title: "المستفيدون",
      desc: "سجل مستقل للمؤسسة: بحث وفلاتر وأرشفة وصلاحيات لكل عملية.",
      icon: <HeartHandshake size={24} />,
      badge: "اختيارية",
    },
  ];

  return (
    <>
      <div className={styles.subHeaderDivider}>
        <span>الوحدات</span>
      </div>

      <div className={styles.coreGrid}>
        {modules.map((item) => (
          <div key={item.title} className={styles.coreCard}>
            <span className={styles.badge}>{item.badge}</span>
            <div className={styles.iconWrapper}>{item.icon}</div>
            <h3>{item.title}</h3>
            <p>{item.desc}</p>
          </div>
        ))}
      </div>
    </>
  );
}
