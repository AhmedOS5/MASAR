"use client";

import React from "react";
import Link from "next/link";
import { Info, AlertTriangle, CheckCircle, Clock } from "lucide-react";
import styles from "../notifications.module.css";

export default function NotificationItem({ notification, onRead }) {
  const { id, title, message, time, type, isRead, link } = notification;

  // تحديد الأيقونة واللون بناءً على نوع الإشعار
  const getTypeStyles = () => {
    switch (type) {
      case "alert":
        return { icon: <AlertTriangle size={20} />, className: styles.typeAlert };
      case "task":
        return { icon: <CheckCircle size={20} />, className: styles.typeTask };
      case "system":
      default:
        return { icon: <Info size={20} />, className: styles.typeSystem };
    }
  };

  const { icon, className } = getTypeStyles();

  return (
    // A card holding a link and a button cannot itself be a button (nested interactive controls): a click anywhere on
    // it still marks it read for mouse users, while keyboard and screen-reader users get the real button below.
    <article className={styles.notificationCard} onClick={() => !isRead && onRead(id)}>
      {!isRead && <div className={styles.unreadDot}></div>}
      
      <div className={`${styles.iconWrapper} ${className}`}>
        {icon}
      </div>

      <div className={styles.contentWrapper}>
        <div className={styles.cardHeader}>
          <h4 className={styles.cardTitle}>{title}</h4>
          <span className={styles.cardTime}>
            <Clock size={12} aria-hidden="true" />
            {time}
          </span>
        </div>
        <p className={styles.cardMessage}>{message}</p>
        
        {((type === "task" && link) || !isRead) && (
          <div className={styles.cardAction}>
            {type === "task" && link && (
              <Link href={link} className={styles.cardBtn} onClick={(e) => e.stopPropagation()}>
                عرض المهمة
              </Link>
            )}
            {!isRead && (
              <button
                type="button"
                className={styles.cardBtn}
                aria-label={`تحديد «${title}» كمقروء`}
                onClick={(e) => {
                  e.stopPropagation();
                  onRead(id);
                }}
              >
                تحديد كمقروء
              </button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
